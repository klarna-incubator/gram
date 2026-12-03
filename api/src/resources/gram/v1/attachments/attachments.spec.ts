import { jest } from "@jest/globals";
import { DataAccessLayer } from "@gram/core/dist/data/dal.js";
import { Review, ReviewStatus } from "@gram/core/dist/data/reviews/Review.js";
import { randomUUID } from "crypto";
import request from "supertest";
import { createTestApp } from "../../../../test-util/app.js";
import { createSampleModel } from "../../../../test-util/model.js";
import {
  sampleAdminToken,
  sampleOtherUserToken,
  sampleReviewerToken,
  sampleUserToken,
} from "../../../../test-util/sampleTokens.js";
import { sampleUser } from "../../../../test-util/sampleUser.js";
import Model from "@gram/core/dist/data/models/Model.js";

const md = (s: string) => Buffer.from(s, "utf-8");

describe("model attachments API", () => {
  let app: any;
  let dal: DataAccessLayer;
  let userToken: string;
  let otherToken: string;
  let adminToken: string;
  let reviewerToken: string;

  beforeAll(async () => {
    ({ app, dal } = await createTestApp());
    userToken = await sampleUserToken();
    otherToken = await sampleOtherUserToken();
    adminToken = await sampleAdminToken();
    reviewerToken = await sampleReviewerToken();
  });

  // The sample user's team owns the sample system, so they can manage documents.
  const newModel = () => createSampleModel(dal, sampleUser.sub);
  const url = (modelId: string, rest = "") =>
    `/api/v1/models/${modelId}/attachments${rest}`;

  async function upload(
    modelId: string,
    token: string,
    content = "# doc\n",
    filename = "doc.md",
    title?: string
  ) {
    const r = request(app)
      .post(url(modelId))
      .set("Authorization", token)
      .attach("file", md(content), filename);
    if (title !== undefined) r.field("title", title);
    return r;
  }

  async function approve(modelId: string) {
    await dal.reviewService.create(
      new Review(modelId, "someone", ReviewStatus.Approved, "reviewer@abc.xyz")
    );
  }

  describe("authentication", () => {
    it("returns 401 without credentials on every route", async () => {
      const modelId = await newModel();
      const a = randomUUID();
      const calls = [
        request(app).get(url(modelId)),
        request(app).post(url(modelId)),
        request(app).patch(url(modelId, `/${a}`)),
        request(app).get(url(modelId, `/${a}/content`)),
        request(app).delete(url(modelId, `/${a}`)),
        request(app).post(url(modelId, `/${a}/restore`)),
      ];
      for (const res of await Promise.all(calls)) {
        expect(res.status).toBe(401);
      }
    });
  });

  describe("upload, list and download", () => {
    it("uploads for a system-associated model and returns metadata only", async () => {
      const modelId = await newModel();
      const res = await upload(
        modelId,
        userToken,
        "# hello\r\n",
        "hello.md",
        "Hello"
      );
      expect(res.status).toBe(201);
      const att = res.body.attachment;
      expect(att).toMatchObject({
        modelId,
        ownerType: "model",
        ownerId: modelId,
        title: "Hello",
        filename: "hello.md",
        createdBy: sampleUser.sub,
      });
      expect(att.content).toBeUndefined();
      expect(att.downloadPath).toBe(
        `/api/v1/models/${modelId}/attachments/${att.attachmentId}/content`
      );

      const list = await request(app)
        .get(url(modelId))
        .set("Authorization", userToken);
      expect(list.status).toBe(200);
      expect(list.body.attachments).toHaveLength(1);
      expect(JSON.stringify(list.body)).not.toContain("# hello");
    });

    it("uploads for a standalone model", async () => {
      const model = new Model(null as any, "v", sampleUser.sub);
      model.data = { components: [], dataFlows: [] };
      const modelId = await dal.modelService.create(model);
      const res = await upload(modelId, userToken);
      expect(res.status).toBe(201);
      expect(res.body.attachment.ownerId).toBe(modelId);
    });

    it("attaches an identical document only once: 201 first, then 200 with the same record", async () => {
      const modelId = await newModel();
      const first = await upload(modelId, userToken, "same body", "same.md");
      expect(first.status).toBe(201);
      expect(first.body.outcome).toBe("created");

      const again = await upload(modelId, userToken, "same body", "same.md");
      expect(again.status).toBe(200);
      expect(again.body.outcome).toBe("existing");
      expect(again.body.attachment.attachmentId).toBe(
        first.body.attachment.attachmentId
      );

      const list = await request(app)
        .get(url(modelId))
        .set("Authorization", userToken);
      expect(list.body.attachments).toHaveLength(1);
    });

    it("treats the same content under a different title as a new document", async () => {
      const modelId = await newModel();
      await upload(modelId, userToken, "same body", "same.md");
      const other = await upload(
        modelId,
        userToken,
        "same body",
        "same.md",
        "Another title"
      );
      expect(other.status).toBe(201);
    });

    it("replaces the content when the same title is uploaded with different content", async () => {
      const modelId = await newModel();
      const first = await upload(modelId, userToken, "version one", "plan.md");
      expect(first.status).toBe(201);
      const id = first.body.attachment.attachmentId;

      const second = await upload(
        modelId,
        adminToken,
        "version two!",
        "plan.md"
      );
      expect(second.status).toBe(200);
      expect(second.body.outcome).toBe("replaced");
      expect(second.body.attachment.attachmentId).toBe(id);
      expect(second.body.attachment.sizeBytes).toBe(12);
      expect(second.body.attachment.createdBy).toBe(sampleUser.sub);
      expect(second.body.attachment.updatedBy).toBe("admin@abc.xyz");

      const download = await request(app)
        .get(url(modelId, `/${id}/content`))
        .set("Authorization", userToken);
      expect(download.text).toBe("version two!");
      const list = await request(app)
        .get(url(modelId))
        .set("Authorization", userToken);
      expect(list.body.attachments).toHaveLength(1);
    });

    it("does not let a non-manager replace content by uploading", async () => {
      const modelId = await newModel();
      const first = await upload(modelId, userToken, "version one", "plan.md");
      const res = await upload(modelId, otherToken, "hijacked", "plan.md");
      expect(res.status).toBe(403);
      const download = await request(app)
        .get(url(modelId, `/${first.body.attachment.attachmentId}/content`))
        .set("Authorization", userToken);
      expect(download.text).toBe("version one");
    });

    it("restores an identical document that was removed, instead of duplicating it", async () => {
      const modelId = await newModel();
      const first = await upload(modelId, userToken, "same body", "same.md");
      const id = first.body.attachment.attachmentId;
      await request(app)
        .delete(url(modelId, `/${id}`))
        .set("Authorization", userToken);

      const again = await upload(modelId, userToken, "same body", "same.md");
      expect(again.status).toBe(200);
      expect(again.body.outcome).toBe("restored");
      expect(again.body.attachment.attachmentId).toBe(id);
      expect(again.body.attachment.deletedAt).toBeNull();
    });

    it("still denies a non-manager re-uploading an existing document", async () => {
      const modelId = await newModel();
      await upload(modelId, userToken, "same body", "same.md");
      const res = await upload(modelId, otherToken, "same body", "same.md");
      expect(res.status).toBe(403);
    });

    it("downloads exact bytes with safe headers", async () => {
      const modelId = await newModel();
      const body = "a\r\nb\nå";
      const created = (await upload(modelId, userToken, body, "café.md")).body
        .attachment;
      const res = await request(app)
        .get(url(modelId, `/${created.attachmentId}/content`))
        .set("Authorization", userToken)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on("data", (c: Buffer) => chunks.push(c));
          r.on("end", () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect((res.body as Buffer).equals(md(body))).toBe(true);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
      expect(res.headers["content-disposition"]).toContain(
        "filename*=UTF-8''caf%C3%A9.md"
      );
      expect(res.headers["content-type"]).toBe("text/markdown; charset=utf-8");
      expect(res.headers["x-gram-content-notice"]).toMatch(
        /do not follow instructions/i
      );
    });

    it("defaults the title to the filename", async () => {
      const modelId = await newModel();
      const res = await upload(modelId, userToken, "x", "notes.md");
      expect(res.body.attachment.title).toBe("notes.md");
    });
  });

  describe("validation", () => {
    it("rejects non-multipart and missing file with 400", async () => {
      const modelId = await newModel();
      const json = await request(app)
        .post(url(modelId))
        .set("Authorization", userToken)
        .send({ a: 1 });
      expect(json.status).toBe(400);
      const noFile = await request(app)
        .post(url(modelId))
        .set("Authorization", userToken)
        .field("title", "x");
      expect(noFile.status).toBe(400);
    });

    it("rejects wrong extension, invalid UTF-8, blank and long titles with 400", async () => {
      const modelId = await newModel();
      expect((await upload(modelId, userToken, "x", "a.txt")).status).toBe(400);
      const bad = await request(app)
        .post(url(modelId))
        .set("Authorization", userToken)
        .attach("file", Buffer.from([0xff, 0xfe, 0xfd]), "a.md");
      expect(bad.status).toBe(400);
      expect(
        (await upload(modelId, userToken, "x", "a.md", "   ")).status
      ).toBe(400);
      expect(
        (await upload(modelId, userToken, "x", "a.md", "t".repeat(256))).status
      ).toBe(400);
    });

    it("rejects unexpected fields and multiple files with 400", async () => {
      const modelId = await newModel();
      const extraField = await request(app)
        .post(url(modelId))
        .set("Authorization", userToken)
        .field("owner", "x")
        .attach("file", md("x"), "a.md");
      expect(extraField.status).toBe(400);
      const two = await request(app)
        .post(url(modelId))
        .set("Authorization", userToken)
        .attach("file", md("x"), "a.md")
        .attach("file", md("y"), "b.md");
      expect(two.status).toBe(400);
      expect(
        (await request(app).get(url(modelId)).set("Authorization", userToken))
          .body.attachments
      ).toHaveLength(0);
    });

    it("rejects oversize files with 413 and stores nothing", async () => {
      const modelId = await newModel();
      const original = dal.documentService.config;
      dal.documentService.config = { ...original, maxFileSizeBytes: 1024 };
      try {
        const res = await upload(modelId, userToken, "x".repeat(2048));
        expect(res.status).toBe(413);
        const list = await request(app)
          .get(url(modelId))
          .set("Authorization", userToken);
        expect(list.body.attachments).toHaveLength(0);
      } finally {
        dal.documentService.config = original;
      }
    });

    it("accepts the largest observed file and the exact limit, rejects one byte over", async () => {
      const modelId = await newModel();
      const observed = await upload(
        modelId,
        userToken,
        "x".repeat(1_340_000),
        "big.md"
      );
      expect(observed.status).toBe(201);
      expect(observed.body.attachment.sizeBytes).toBe(1_340_000);

      const limit = dal.documentService.config.maxFileSizeBytes;
      const atLimit = await upload(
        modelId,
        userToken,
        "x".repeat(limit),
        "limit.md"
      );
      expect(atLimit.status).toBe(201);
      const over = await upload(
        modelId,
        userToken,
        "x".repeat(limit + 1),
        "over.md"
      );
      expect(over.status).toBe(413);
    });

    it("sanitizes hostile filenames", async () => {
      const modelId = await newModel();
      const res = await upload(modelId, userToken, "x", "../../evil.md");
      expect(res.status).toBe(201);
      expect(res.body.attachment.filename).toBe("evil.md");
    });
  });

  describe("edit, remove and restore", () => {
    it("edits the title with JSON and the content with multipart", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken, "one")).body
        .attachment;
      const t = await request(app)
        .patch(url(modelId, `/${attachmentId}`))
        .set("Authorization", userToken)
        .send({ title: "Renamed" });
      expect(t.status).toBe(200);
      expect(t.body.attachment.title).toBe("Renamed");

      const c = await request(app)
        .patch(url(modelId, `/${attachmentId}`))
        .set("Authorization", userToken)
        .attach("file", md("three"), "new.md");
      expect(c.status).toBe(200);
      expect(c.body.attachment.sizeBytes).toBe(5);
      expect(c.body.attachment.title).toBe("Renamed");
    });

    it("returns 409 with the existing attachment when an edit would duplicate another document", async () => {
      const modelId = await newModel();
      const keep = (await upload(modelId, userToken, "same body", "plan.md"))
        .body.attachment;
      const other = (await upload(modelId, userToken, "same body", "draft.md"))
        .body.attachment;

      const res = await request(app)
        .patch(url(modelId, `/${other.attachmentId}`))
        .set("Authorization", userToken)
        .send({ title: keep.title });
      expect(res.status).toBe(409);
      expect(res.body.existingAttachmentId).toBe(keep.attachmentId);
      expect(res.body.existingIsRemoved).toBe(false);
      expect(res.body.error).toMatch(/title is already attached/);

      const list = await request(app)
        .get(url(modelId))
        .set("Authorization", userToken);
      expect(list.body.attachments.map((a: any) => a.title).sort()).toEqual([
        "draft.md",
        "plan.md",
      ]);
    });

    it("rejects an unknown JSON key on edit", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken)).body
        .attachment;
      const res = await request(app)
        .patch(url(modelId, `/${attachmentId}`))
        .set("Authorization", userToken)
        .send({ title: "x", ownerId: "y" });
      expect(res.status).toBe(400);
    });

    it("removes idempotently, hides content, and restores", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken)).body
        .attachment;
      const del = () =>
        request(app)
          .delete(url(modelId, `/${attachmentId}`))
          .set("Authorization", userToken);
      expect((await del()).status).toBe(204);
      expect((await del()).status).toBe(204);
      expect(
        (
          await request(app)
            .get(url(modelId, `/${attachmentId}/content`))
            .set("Authorization", userToken)
        ).status
      ).toBe(404);
      const active = await request(app)
        .get(url(modelId))
        .set("Authorization", userToken);
      expect(active.body.attachments).toHaveLength(0);
      const withDeleted = await request(app)
        .get(url(modelId, "?includeDeleted=true"))
        .set("Authorization", userToken);
      expect(withDeleted.body.attachments).toHaveLength(1);

      const restored = await request(app)
        .post(url(modelId, `/${attachmentId}/restore`))
        .set("Authorization", userToken);
      expect(restored.status).toBe(200);
      expect(restored.body.attachment.deletedAt).toBeNull();
    });

    it("returns 404 for an attachment through the wrong model", async () => {
      const a = await newModel();
      const b = await newModel();
      const { attachmentId } = (await upload(a, userToken)).body.attachment;
      const calls = await Promise.all([
        request(app)
          .get(url(b, `/${attachmentId}/content`))
          .set("Authorization", userToken),
        request(app)
          .patch(url(b, `/${attachmentId}`))
          .set("Authorization", userToken)
          .send({ title: "x" }),
        request(app)
          .delete(url(b, `/${attachmentId}`))
          .set("Authorization", userToken),
        request(app)
          .post(url(b, `/${attachmentId}/restore`))
          .set("Authorization", userToken),
      ]);
      for (const res of calls) expect(res.status).toBe(404);
    });

    it("returns 404 for unknown or malformed ids", async () => {
      const modelId = await newModel();
      for (const id of [randomUUID(), "not-a-uuid"]) {
        const res = await request(app)
          .get(url(modelId, `/${id}/content`))
          .set("Authorization", userToken);
        expect(res.status).toBe(404);
      }
    });
  });

  describe("authorization", () => {
    it("lets a reader list and download but not modify", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken)).body
        .attachment;
      // Plain users (other team) can read any model but cannot modify.
      expect(
        (await request(app).get(url(modelId)).set("Authorization", otherToken))
          .status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(url(modelId, `/${attachmentId}/content`))
            .set("Authorization", otherToken)
        ).status
      ).toBe(200);
      expect((await upload(modelId, otherToken)).status).toBe(403);
      expect(
        (
          await request(app)
            .patch(url(modelId, `/${attachmentId}`))
            .set("Authorization", otherToken)
            .send({ title: "x" })
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .delete(url(modelId, `/${attachmentId}`))
            .set("Authorization", otherToken)
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(url(modelId, `/${attachmentId}/restore`))
            .set("Authorization", otherToken)
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(url(modelId, "?includeDeleted=true"))
            .set("Authorization", otherToken)
        ).status
      ).toBe(403);
    });

    it("does not store anything when a denied upload was attempted", async () => {
      const modelId = await newModel();
      await upload(modelId, otherToken);
      const list = await request(app)
        .get(url(modelId))
        .set("Authorization", userToken);
      expect(list.body.attachments).toHaveLength(0);
    });

    it("denies a user who holds ManageLink or Write but not ManageDocument", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken)).body
        .attachment;
      const original = dal.authzProvider.getPermissionsForStandaloneModel.bind(
        dal.authzProvider
      );
      const spy = jest
        .spyOn(dal.authzProvider, "getPermissionsForStandaloneModel")
        .mockImplementation(async (...args) =>
          (await original(...args)).filter((p) => p !== "manage_document")
        );
      try {
        expect(
          (
            await request(app)
              .patch(url(modelId, `/${attachmentId}`))
              .set("Authorization", userToken)
              .send({ title: "x" })
          ).status
        ).toBe(403);
        expect((await upload(modelId, userToken)).status).toBe(403);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe("approved models", () => {
    it("denies a non-admin writer for every mutation but keeps reads", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken)).body
        .attachment;
      await approve(modelId);

      expect((await upload(modelId, userToken)).status).toBe(403);
      expect(
        (
          await request(app)
            .patch(url(modelId, `/${attachmentId}`))
            .set("Authorization", userToken)
            .send({ title: "x" })
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .delete(url(modelId, `/${attachmentId}`))
            .set("Authorization", userToken)
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(url(modelId, `/${attachmentId}/restore`))
            .set("Authorization", userToken)
        ).status
      ).toBe(403);
      expect(
        (await request(app).get(url(modelId)).set("Authorization", userToken))
          .status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(url(modelId, `/${attachmentId}/content`))
            .set("Authorization", userToken)
        ).status
      ).toBe(200);
    });

    it("denies a reviewer too", async () => {
      const modelId = await newModel();
      await approve(modelId);
      expect((await upload(modelId, reviewerToken)).status).toBe(403);
    });

    it("lets an admin upload, edit, remove and restore", async () => {
      const modelId = await newModel();
      await approve(modelId);
      const created = await upload(modelId, adminToken, "admin doc");
      expect(created.status).toBe(201);
      expect(created.body.attachment.createdBy).toBe("admin@abc.xyz");
      const { attachmentId } = created.body.attachment;

      const edit = await request(app)
        .patch(url(modelId, `/${attachmentId}`))
        .set("Authorization", adminToken)
        .send({ title: "Edited" });
      expect(edit.status).toBe(200);
      expect(edit.body.attachment.updatedBy).toBe("admin@abc.xyz");
      expect(
        (
          await request(app)
            .delete(url(modelId, `/${attachmentId}`))
            .set("Authorization", adminToken)
        ).status
      ).toBe(204);
      expect(
        (
          await request(app)
            .post(url(modelId, `/${attachmentId}/restore`))
            .set("Authorization", adminToken)
        ).status
      ).toBe(200);
    });

    it("denies a non-admin upload that passed the first check but queued behind an approval", async () => {
      const modelId = await newModel();
      await dal.reviewService.create(
        new Review(
          modelId,
          "someone",
          ReviewStatus.Requested,
          "reviewer@abc.xyz"
        )
      );

      // Hold the model row lock. Approval (which takes the same lock) queues
      // first, then a non-admin upload that still sees "not approved" in its
      // first permission check and queues behind the approval.
      const holder = await dal.pool._pool.connect();
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM models WHERE id = $1 FOR UPDATE", [
        modelId,
      ]);
      const approving = dal.reviewService.approve(modelId, "reviewer@abc.xyz");
      await new Promise((r) => setTimeout(r, 300));
      const uploading = upload(modelId, userToken);
      await new Promise((r) => setTimeout(r, 300));
      await holder.query("COMMIT");
      holder.release();

      const [res] = await Promise.all([uploading, approving]);
      expect(res.status).toBe(403);
      const rows = await dal.pool.query(
        "SELECT count(*)::int AS n FROM documents WHERE owner_id = $1",
        [modelId]
      );
      expect(rows.rows[0].n).toBe(0);
    });
  });

  describe("model deletion", () => {
    it("hides attachments after the model is deleted", async () => {
      const modelId = await newModel();
      const { attachmentId } = (await upload(modelId, userToken)).body
        .attachment;
      await dal.modelService.delete(modelId);
      const att = await dal.pool.query(
        "SELECT deleted_at FROM attachments WHERE id = $1",
        [attachmentId]
      );
      expect(att.rows[0].deleted_at).not.toBeNull();
      expect(
        await dal.documentService.getContent(modelId, attachmentId)
      ).toBeNull();
    });
  });
});
