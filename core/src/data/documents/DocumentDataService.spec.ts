import { jest } from "@jest/globals";
import { randomUUID } from "crypto";
import { DataAccessLayer } from "../dal.js";
import Model from "../models/Model.js";
import { createPostgresPool } from "../postgres.js";
import { _deleteAllTheThings } from "../utils.js";
import { DocumentDataService } from "./DocumentDataService.js";
import { config } from "../../config/index.js";
import type { DocumentsConfiguration } from "../../config/GramConfiguration.js";
import {
  ConflictError,
  InvalidInputError,
  NotFoundError,
} from "../../util/errors.js";

const withConfig = (
  overrides: Partial<DocumentsConfiguration> = {}
): DocumentsConfiguration => ({ ...config.documents, ...overrides });

describe("DocumentDataService", () => {
  let dal: DataAccessLayer;
  let svc: DocumentDataService;

  const md = (text: string) => Buffer.from(text, "utf-8");
  // Creates an attachment and returns just its metadata.
  const make = async (...args: Parameters<DocumentDataService["create"]>) =>
    (await svc.create(...args)).attachment;

  async function newModel(systemId: string | null = "sys-1") {
    const model = new Model(systemId as any, "v1", "root");
    model.data = { components: [], dataFlows: [] };
    model.id = await dal.modelService.create(model);
    return model.id!;
  }

  beforeAll(async () => {
    dal = new DataAccessLayer(await createPostgresPool());
    svc = dal.documentService;
  });

  afterEach(async () => {
    svc.config = withConfig();
    await _deleteAllTheThings(dal);
  });

  afterAll(async () => {
    await dal.pool.end();
  });

  describe("schema", () => {
    it("rejects non-model and null owners", async () => {
      const insert = (type: string | null, id: string | null) =>
        dal.pool.query(
          `INSERT INTO documents (owner_type, owner_id, title, filename, size_bytes, sha256, content, created_by, updated_by)
           VALUES ($1, $2, 't', 'f.md', 1, $3, 'a', 'u', 'u')`,
          [type, id, "0".repeat(64)]
        );
      await expect(insert("system", "x")).rejects.toThrow();
      await expect(insert(null, "x")).rejects.toThrow();
      await expect(insert("model", null)).rejects.toThrow();
      await expect(insert("model", "  ")).rejects.toThrow();
    });
  });

  describe("create", () => {
    it("stores one document owned by the model and an attachment", async () => {
      const modelId = await newModel();
      const meta = await make(
        modelId,
        { filename: "notes.md", content: md("# Hi\r\nthere\n") },
        "alice"
      );
      expect(meta.ownerType).toBe("model");
      expect(meta.ownerId).toBe(modelId);
      expect(meta.modelId).toBe(modelId);
      expect(meta.title).toBe("notes.md");
      expect(meta.sizeBytes).toBe(Buffer.byteLength("# Hi\r\nthere\n"));
      expect(meta.createdBy).toBe("alice");
      expect(meta.deletedAt).toBeNull();
    });

    it("round-trips exact bytes and hash without normalizing line endings", async () => {
      const modelId = await newModel();
      const bytes = md("a\r\nb\nåäö");
      const meta = await make(
        modelId,
        { filename: "a.md", content: bytes },
        "u"
      );
      const got = await svc.getContent(modelId, meta.attachmentId);
      expect(got!.content.equals(bytes)).toBe(true);
      expect(meta.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("works for a standalone model", async () => {
      const modelId = await newModel(null);
      const meta = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      expect(meta.ownerId).toBe(modelId);
    });

    it("attaches the same content and title only once, returning the existing attachment", async () => {
      const modelId = await newModel();
      const first = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "u"
      );
      expect(first.outcome).toBe("created");

      const events: any[] = [];
      svc.once("updated-for", (e) => events.push(e));
      const second = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "other"
      );
      expect(second.outcome).toBe("existing");
      expect(second.attachment.attachmentId).toBe(
        first.attachment.attachmentId
      );
      expect(second.attachment.documentId).toBe(first.attachment.documentId);
      expect(second.attachment.createdBy).toBe("u");
      expect(events).toHaveLength(0);
      expect(await svc.list(modelId)).toHaveLength(1);
      const docs = await dal.pool.query(
        "SELECT count(*)::int AS n FROM documents"
      );
      expect(docs.rows[0].n).toBe(1);
    });

    it("treats the same content under a different title as a different document", async () => {
      const modelId = await newModel();
      const first = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "u"
      );
      const other = await svc.create(
        modelId,
        { filename: "a.md", title: "Other", content: md("same") },
        "u"
      );
      expect(other.outcome).toBe("created");
      expect(other.attachment.documentId).not.toBe(first.attachment.documentId);
      expect(await svc.list(modelId)).toHaveLength(2);
    });

    it("replaces the content in place when the same title is uploaded with different content", async () => {
      const modelId = await newModel();
      const first = await svc.create(
        modelId,
        { filename: "plan.md", content: md("v1") },
        "alice"
      );
      const events: any[] = [];
      svc.once("updated-for", (e) => events.push(e));

      const second = await svc.create(
        modelId,
        { filename: "plan.md", content: md("version two") },
        "bob"
      );
      expect(second.outcome).toBe("replaced");
      expect(second.attachment.attachmentId).toBe(
        first.attachment.attachmentId
      );
      expect(second.attachment.documentId).toBe(first.attachment.documentId);
      expect(second.attachment.title).toBe("plan.md");
      expect(second.attachment.sizeBytes).toBe(11);
      expect(second.attachment.sha256).not.toBe(first.attachment.sha256);
      expect(second.attachment.createdBy).toBe("alice");
      expect(second.attachment.updatedBy).toBe("bob");
      expect(events).toEqual([{ modelId }]);
      const got = await svc.getContent(modelId, first.attachment.attachmentId);
      expect(got!.content.toString()).toBe("version two");
      expect(await svc.list(modelId)).toHaveLength(1);
    });

    it("only replaces within the same model", async () => {
      const a = await newModel();
      const b = await newModel();
      const inA = await svc.create(
        a,
        { filename: "plan.md", content: md("A") },
        "u"
      );
      const inB = await svc.create(
        b,
        { filename: "plan.md", content: md("B") },
        "u"
      );
      expect(inB.outcome).toBe("created");
      expect(
        (await svc.getContent(
          a,
          inA.attachment.attachmentId
        ))!.content.toString()
      ).toBe("A");
    });

    it("compares titles and content exactly, without trimming or normalizing", async () => {
      const modelId = await newModel();
      await svc.create(
        modelId,
        { filename: "a.md", title: "Notes", content: md("a\n") },
        "u"
      );
      const caseDiff = await svc.create(
        modelId,
        { filename: "a.md", title: "notes", content: md("a\n") },
        "u"
      );
      const eolDiff = await svc.create(
        modelId,
        { filename: "a.md", title: "Notes", content: md("a\r\n") },
        "u"
      );
      expect(caseDiff.outcome).toBe("created");
      // Different bytes (line endings are not normalized), same title: replaces.
      expect(eolDiff.outcome).toBe("replaced");
    });

    it("deduplicates per model, not across models", async () => {
      const a = await newModel();
      const b = await newModel();
      const one = await svc.create(
        a,
        { filename: "a.md", content: md("same") },
        "u"
      );
      const two = await svc.create(
        b,
        { filename: "a.md", content: md("same") },
        "u"
      );
      expect(two.outcome).toBe("created");
      expect(two.attachment.documentId).not.toBe(one.attachment.documentId);
    });

    it("restores an identical document that was removed within retention", async () => {
      const modelId = await newModel();
      const first = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "u"
      );
      await svc.remove(modelId, first.attachment.attachmentId);
      const again = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "u"
      );
      expect(again.outcome).toBe("restored");
      expect(again.attachment.attachmentId).toBe(first.attachment.attachmentId);
      expect(again.attachment.deletedAt).toBeNull();
      expect(await svc.list(modelId)).toHaveLength(1);
    });

    it("restores a removed document with the same title and takes the uploaded content", async () => {
      const modelId = await newModel();
      const first = await svc.create(
        modelId,
        { filename: "a.md", content: md("old") },
        "u"
      );
      await svc.remove(modelId, first.attachment.attachmentId);
      const again = await svc.create(
        modelId,
        { filename: "a.md", content: md("newer content") },
        "u"
      );
      expect(again.outcome).toBe("restored");
      expect(again.attachment.attachmentId).toBe(first.attachment.attachmentId);
      expect(again.attachment.sizeBytes).toBe(13);
      const got = await svc.getContent(modelId, first.attachment.attachmentId);
      expect(got!.content.toString()).toBe("newer content");
    });

    it("replaces an identical document whose removal already expired", async () => {
      const modelId = await newModel();
      const first = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "u"
      );
      await svc.remove(modelId, first.attachment.attachmentId);
      await dal.pool.query(
        `UPDATE attachments SET deleted_at = now() - interval '91 days' WHERE id = $1`,
        [first.attachment.attachmentId]
      );
      const again = await svc.create(
        modelId,
        { filename: "a.md", content: md("same") },
        "u"
      );
      expect(again.outcome).toBe("created");
      expect(again.attachment.attachmentId).not.toBe(
        first.attachment.attachmentId
      );
      expect(await svc.list(modelId)).toHaveLength(1);
    });

    it("resolves concurrent identical uploads to one document", async () => {
      const modelId = await newModel();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          svc.create(modelId, { filename: "a.md", content: md("same") }, "u")
        )
      );
      expect(results.filter((r) => r.outcome === "created")).toHaveLength(1);
      expect(new Set(results.map((r) => r.attachment.attachmentId)).size).toBe(
        1
      );
      expect(await svc.list(modelId)).toHaveLength(1);
    });

    it("resolves concurrent uploads of one title to a single document with one of the contents", async () => {
      const modelId = await newModel();
      const results = await Promise.all(
        ["one", "two", "three", "four"].map((c) =>
          svc.create(modelId, { filename: "a.md", content: md(c) }, "u")
        )
      );
      expect(results.filter((r) => r.outcome === "created")).toHaveLength(1);
      expect(new Set(results.map((r) => r.attachment.attachmentId)).size).toBe(
        1
      );
      expect(await svc.list(modelId)).toHaveLength(1);
    });

    it("enforces uniqueness in the database as a backstop", async () => {
      const modelId = await newModel();
      await svc.create(modelId, { filename: "a.md", content: md("same") }, "u");
      const dup = () =>
        dal.pool.query(
          `INSERT INTO documents (owner_type, owner_id, title, filename, size_bytes, sha256, content, created_by, updated_by)
           SELECT owner_type, owner_id, title, filename, size_bytes, sha256, content, created_by, updated_by FROM documents LIMIT 1`
        );
      await expect(dup()).rejects.toThrow(/documents_owner_title_unique/);
    });

    it("rejects a missing or invalid model and leaves no rows", async () => {
      await expect(
        svc.create(randomUUID(), { filename: "a.md", content: md("x") }, "u")
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        svc.create("not-a-uuid", { filename: "a.md", content: md("x") }, "u")
      ).rejects.toBeInstanceOf(NotFoundError);
      const docs = await dal.pool.query(
        "SELECT count(*)::int AS n FROM documents"
      );
      expect(docs.rows[0].n).toBe(0);
    });

    it("rejects blank/oversize titles, empty and oversize content", async () => {
      const modelId = await newModel();
      await expect(
        svc.create(
          modelId,
          { filename: "a.md", title: "  ", content: md("x") },
          "u"
        )
      ).rejects.toBeInstanceOf(InvalidInputError);
      await expect(
        svc.create(
          modelId,
          { filename: "a.md", title: "x".repeat(256), content: md("x") },
          "u"
        )
      ).rejects.toBeInstanceOf(InvalidInputError);
      await expect(
        svc.create(modelId, { filename: "a.md", content: Buffer.alloc(0) }, "u")
      ).rejects.toBeInstanceOf(InvalidInputError);
      svc.config = withConfig({ maxFileSizeBytes: 4 });
      await expect(
        svc.create(modelId, { filename: "a.md", content: md("12345") }, "u")
      ).rejects.toBeInstanceOf(InvalidInputError);
    });

    it("sanitizes filenames", async () => {
      const modelId = await newModel();
      const meta = await make(
        modelId,
        { filename: '../../etc/pa"ss\u0000wd.md', content: md("x") },
        "u"
      );
      expect(meta.filename).toBe("passwd.md");
    });

    it("rolls back the document when authorization fails under the lock", async () => {
      const modelId = await newModel();
      await expect(
        svc.create(
          modelId,
          { filename: "a.md", content: md("x") },
          "u",
          async () => {
            throw new Error("denied");
          }
        )
      ).rejects.toThrow("denied");
      const docs = await dal.pool.query(
        "SELECT count(*)::int AS n FROM documents"
      );
      expect(docs.rows[0].n).toBe(0);
    });

    it("emits a metadata-only updated-for event", async () => {
      const modelId = await newModel();
      const events: any[] = [];
      svc.once("updated-for", (e) => events.push(e));
      await make(modelId, { filename: "a.md", content: md("x") }, "u");
      expect(events).toEqual([{ modelId }]);
    });
  });

  describe("list", () => {
    it("excludes content and deleted models' items", async () => {
      const modelId = await newModel();
      await make(modelId, { filename: "a.md", content: md("x") }, "u");
      const list = await svc.list(modelId);
      expect(list).toHaveLength(1);
      expect(Object.keys(list[0])).not.toContain("content");
      await dal.modelService.delete(modelId);
      expect(await svc.list(modelId)).toHaveLength(0);
    });

    it("lists newest first", async () => {
      const modelId = await newModel();
      const first = await make(
        modelId,
        { filename: "first.md", content: md("1") },
        "u"
      );
      await new Promise((r) => setTimeout(r, 10));
      const second = await make(
        modelId,
        { filename: "second.md", content: md("2") },
        "u"
      );
      const list = await svc.list(modelId);
      expect(list.map((a) => a.attachmentId)).toEqual([
        second.attachmentId,
        first.attachmentId,
      ]);
    });

    it("does not leak attachments across models", async () => {
      const a = await newModel();
      const b = await newModel();
      await make(a, { filename: "a.md", content: md("x") }, "u");
      expect(await svc.list(b)).toHaveLength(0);
    });
  });

  describe("update", () => {
    it("edits title in place without touching another model", async () => {
      const a = await newModel();
      const b = await newModel();
      const ma = await make(a, { filename: "a.md", content: md("same") }, "u");
      const mb = await make(b, { filename: "a.md", content: md("same") }, "u");
      const updated = await svc.update(
        a,
        ma.attachmentId,
        { title: "New" },
        "bob"
      );
      expect(updated.title).toBe("New");
      expect(updated.documentId).toBe(ma.documentId);
      expect(updated.updatedBy).toBe("bob");
      expect((await svc.getMetadata(b, mb.attachmentId))!.title).toBe("a.md");
    });

    it("replaces content and recomputes size and hash", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("one") },
        "u"
      );
      const updated = await svc.update(
        modelId,
        m.attachmentId,
        { file: { filename: "b.md", content: md("three") } },
        "bob"
      );
      expect(updated.sizeBytes).toBe(5);
      expect(updated.sha256).not.toBe(m.sha256);
      expect(updated.filename).toBe("b.md");
      const got = await svc.getContent(modelId, m.attachmentId);
      expect(got!.content.toString()).toBe("three");
    });

    it("is a no-op for unchanged values", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("one") },
        "u"
      );
      const events: any[] = [];
      svc.once("updated-for", (e) => events.push(e));
      const same = await svc.update(
        modelId,
        m.attachmentId,
        { title: m.title },
        "bob"
      );
      expect(same.updatedAt).toEqual(m.updatedAt);
      expect(same.updatedBy).toBe("u");
      expect(events).toHaveLength(0);
    });

    it("rejects a title edit that would duplicate another document, without changes", async () => {
      const modelId = await newModel();
      const keep = await make(
        modelId,
        { filename: "a.md", title: "Plan", content: md("same") },
        "u"
      );
      const other = await make(
        modelId,
        { filename: "b.md", title: "Draft", content: md("same") },
        "u"
      );
      const err = await svc
        .update(modelId, other.attachmentId, { title: "Plan" }, "u")
        .catch((e) => e);
      expect(err).toBeInstanceOf(ConflictError);
      expect(err.details).toEqual({
        existingAttachmentId: keep.attachmentId,
        existingIsRemoved: false,
      });
      expect(err.message).toMatch(/title is already attached/);
      expect((await svc.getMetadata(modelId, other.attachmentId))!.title).toBe(
        "Draft"
      );
    });

    it("flags when the clashing document is a removed one", async () => {
      const modelId = await newModel();
      const keep = await make(
        modelId,
        { filename: "a.md", title: "Plan", content: md("same") },
        "u"
      );
      const other = await make(
        modelId,
        { filename: "b.md", title: "Draft", content: md("same") },
        "u"
      );
      await svc.remove(modelId, keep.attachmentId);
      const err = await svc
        .update(modelId, other.attachmentId, { title: "Plan" }, "u")
        .catch((e) => e);
      expect(err).toBeInstanceOf(ConflictError);
      expect(err.details.existingIsRemoved).toBe(true);
    });

    it("allows an edit that only matches documents on other models", async () => {
      const a = await newModel();
      const b = await newModel();
      await make(
        a,
        { filename: "a.md", title: "Plan", content: md("same") },
        "u"
      );
      const other = await make(
        b,
        { filename: "b.md", title: "Draft", content: md("same") },
        "u"
      );
      const updated = await svc.update(
        b,
        other.attachmentId,
        { title: "Plan" },
        "u"
      );
      expect(updated.title).toBe("Plan");
    });

    it("returns not found through the wrong model or for a deleted attachment", async () => {
      const a = await newModel();
      const b = await newModel();
      const m = await make(a, { filename: "a.md", content: md("x") }, "u");
      await expect(
        svc.update(b, m.attachmentId, { title: "T" }, "u")
      ).rejects.toBeInstanceOf(NotFoundError);
      await svc.remove(a, m.attachmentId);
      await expect(
        svc.update(a, m.attachmentId, { title: "T" }, "u")
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("remove and restore", () => {
    it("hides a removed attachment and its content", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      expect(await svc.remove(modelId, m.attachmentId)).toBe(true);
      expect(await svc.list(modelId)).toHaveLength(0);
      expect(await svc.getContent(modelId, m.attachmentId)).toBeNull();
      expect(await svc.list(modelId, { includeDeleted: true })).toHaveLength(1);
    });

    it("keeps the original deletion time on repeated removal", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      await svc.remove(modelId, m.attachmentId);
      const first = (await svc.getMetadata(modelId, m.attachmentId))!.deletedAt;
      await new Promise((r) => setTimeout(r, 20));
      await svc.remove(modelId, m.attachmentId);
      const second = (await svc.getMetadata(modelId, m.attachmentId))!
        .deletedAt;
      expect(second).toEqual(first);
    });

    it("returns false when removing through the wrong model", async () => {
      const a = await newModel();
      const b = await newModel();
      const m = await make(a, { filename: "a.md", content: md("x") }, "u");
      expect(await svc.remove(b, m.attachmentId)).toBe(false);
      expect(await svc.list(a)).toHaveLength(1);
    });

    it("restores within retention", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      await svc.remove(modelId, m.attachmentId);
      const restored = await svc.restore(modelId, m.attachmentId);
      expect(restored.deletedAt).toBeNull();
      expect(restored.documentId).toBe(m.documentId);
      expect(await svc.list(modelId)).toHaveLength(1);
    });

    it("does not restore after retention, even before cleanup ran", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      await svc.remove(modelId, m.attachmentId);
      await dal.pool.query(
        `UPDATE attachments SET deleted_at = now() - interval '91 days' WHERE id = $1`,
        [m.attachmentId]
      );
      await expect(svc.restore(modelId, m.attachmentId)).rejects.toBeInstanceOf(
        NotFoundError
      );
      expect(await svc.list(modelId, { includeDeleted: true })).toHaveLength(0);
    });
  });

  describe("model deletion", () => {
    it("soft-deletes attachments atomically with the model", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      await dal.modelService.delete(modelId);
      const row = await dal.pool.query(
        "SELECT deleted_at FROM attachments WHERE id = $1",
        [m.attachmentId]
      );
      expect(row.rows[0].deleted_at).not.toBeNull();
      expect(await svc.getContent(modelId, m.attachmentId)).toBeNull();
    });
  });

  describe("cleanup", () => {
    async function ageAttachment(id: string, days: number) {
      await dal.pool.query(
        `UPDATE attachments SET deleted_at = now() - make_interval(days => $2::int) WHERE id = $1`,
        [id, days]
      );
    }
    const counts = async () =>
      (
        await dal.pool.query(
          `SELECT (SELECT count(*)::int FROM attachments) AS a, (SELECT count(*)::int FROM documents) AS d`
        )
      ).rows[0];

    it("purges expired attachments and their documents at the 90-day boundary", async () => {
      const modelId = await newModel();
      const old = await make(
        modelId,
        { filename: "a.md", content: md("1") },
        "u"
      );
      const edge = await make(
        modelId,
        { filename: "b.md", content: md("2") },
        "u"
      );
      const fresh = await make(
        modelId,
        { filename: "c.md", content: md("3") },
        "u"
      );
      await ageAttachment(old.attachmentId, 91);
      await ageAttachment(edge.attachmentId, 89);
      await svc.remove(modelId, fresh.attachmentId);

      const result = await svc.cleanup();
      expect(result).toEqual({
        attachmentsPurged: 1,
        documentsPurged: 1,
        skipped: false,
      });
      expect(await counts()).toEqual({ a: 2, d: 2 });
    });

    it("keeps active attachments and unexpired documents", async () => {
      const modelId = await newModel();
      await make(modelId, { filename: "a.md", content: md("1") }, "u");
      const result = await svc.cleanup();
      expect(result).toEqual({
        attachmentsPurged: 0,
        documentsPurged: 0,
        skipped: false,
      });
      expect(await counts()).toEqual({ a: 1, d: 1 });
    });

    it("bounds work per sweep by batch size", async () => {
      const modelId = await newModel();
      svc.config = withConfig({ cleanupBatchSize: 2 });
      for (let i = 0; i < 3; i++) {
        const m = await make(
          modelId,
          { filename: `f${i}.md`, content: md(`${i}`) },
          "u"
        );
        await ageAttachment(m.attachmentId, 100);
      }
      const first = await svc.cleanup();
      expect(first.attachmentsPurged).toBe(2);
      const second = await svc.cleanup();
      expect(second.attachmentsPurged).toBe(1);
      expect(await counts()).toEqual({ a: 0, d: 0 });
    });

    it("skips when another sweep holds the advisory lock", async () => {
      const holder = await dal.pool._pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT pg_advisory_xact_lock(7340001)");
        const result = await svc.cleanup();
        expect(result.skipped).toBe(true);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
    });

    it("a restore that wins over cleanup keeps its content", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("keep") },
        "u"
      );
      await svc.remove(modelId, m.attachmentId);
      await ageAttachment(m.attachmentId, 80);
      await svc.restore(modelId, m.attachmentId);
      await svc.cleanup();
      const got = await svc.getContent(modelId, m.attachmentId);
      expect(got!.content.toString()).toBe("keep");
    });

    it("never loses content when cleanup races restore, in separate transactions", async () => {
      const modelId = await newModel();
      for (let round = 0; round < 15; round++) {
        const m = await make(
          modelId,
          { filename: "a.md", content: md(`r${round}`) },
          "u"
        );
        await svc.remove(modelId, m.attachmentId);
        // Just inside retention: restore must win or find nothing, never a half state.
        await ageAttachment(m.attachmentId, 89);
        await dal.pool.query(
          `UPDATE attachments SET deleted_at = now() - interval '90 days' + interval '150 ms' WHERE id = $1`,
          [m.attachmentId]
        );
        const [restored] = await Promise.allSettled([
          svc.restore(modelId, m.attachmentId),
          svc.cleanup(),
        ]);
        const got = await svc.getContent(modelId, m.attachmentId);
        if (restored.status === "fulfilled") {
          expect(got!.content.toString()).toBe(`r${round}`);
        } else {
          expect(got).toBeNull();
        }
        // No attachment may point at a missing document (FK) and no document
        // may be left orphaned after a sweep that saw it.
        const orphans = await dal.pool.query(
          `SELECT count(*)::int AS n FROM attachments a LEFT JOIN documents d ON d.id = a.document_id WHERE d.id IS NULL`
        );
        expect(orphans.rows[0].n).toBe(0);
      }
    });

    it("cleanup racing model deletion leaves a consistent state", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      await Promise.all([dal.modelService.delete(modelId), svc.cleanup()]);
      const row = await dal.pool.query(
        "SELECT deleted_at FROM attachments WHERE id = $1",
        [m.attachmentId]
      );
      expect(row.rows[0].deleted_at).not.toBeNull();
      expect(await svc.getContent(modelId, m.attachmentId)).toBeNull();
    });

    it("does not purge a document that gained an attachment concurrently", async () => {
      const modelId = await newModel();
      const m = await make(
        modelId,
        { filename: "a.md", content: md("x") },
        "u"
      );
      await ageAttachment(m.attachmentId, 100);
      // A live attachment references the same document, so only the expired
      // attachment row may go.
      await dal.pool.query(
        `UPDATE attachments SET deleted_at = NULL WHERE id = $1`,
        [m.attachmentId]
      );
      const result = await svc.cleanup();
      expect(result.documentsPurged).toBe(0);
      expect(await counts()).toEqual({ a: 1, d: 1 });
    });
  });
});

describe("document cleanup handler", () => {
  it("does not schedule when disabled, and stops its timer", async () => {
    const { startDocumentCleanup } = await import("./cleanupHandler.js");
    const spy = jest.spyOn(globalThis, "setInterval");
    const disabled = startDocumentCleanup({
      config: withConfig({ cleanupEnabled: false }),
    } as any);
    expect(spy).not.toHaveBeenCalled();
    disabled.stop();

    const enabled = startDocumentCleanup({
      config: withConfig({ cleanupIntervalMs: 1000000 }),
    } as any);
    expect(spy).toHaveBeenCalledTimes(1);
    const clearSpy = jest.spyOn(globalThis, "clearInterval");
    enabled.stop();
    expect(clearSpy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    clearSpy.mockRestore();
  });

  it("captures sweep errors instead of throwing", async () => {
    const { runDocumentCleanup } = await import("./cleanupHandler.js");
    const result = await runDocumentCleanup({
      cleanup: async () => {
        throw new Error("boom");
      },
    } as any);
    expect(result).toBeUndefined();
  });
});
