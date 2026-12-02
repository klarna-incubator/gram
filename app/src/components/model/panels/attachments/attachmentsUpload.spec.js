import {
  errorMessage,
  findReplacements,
  outcomeLabel,
  formatBytes,
  uploadFiles,
  validateFile,
} from "./attachmentsUpload";

const file = (name, size = 10) => ({ name, size });

describe("validateFile", () => {
  it("accepts markdown files within the limit", () => {
    expect(validateFile(file("a.md"), 100)).toBeNull();
    expect(validateFile(file("A.MARKDOWN"), 100)).toBeNull();
  });

  it("rejects other extensions, empty and oversize files", () => {
    expect(validateFile(file("a.txt"), 100)).toMatch(/Markdown/);
    expect(validateFile(file("a.md", 0), 100)).toMatch(/empty/);
    expect(validateFile(file("a.md", 101), 100)).toMatch(/larger than/);
  });

  it("skips the size check when no limit is configured", () => {
    expect(validateFile(file("a.md", 10 ** 9), undefined)).toBeNull();
  });
});

describe("formatBytes", () => {
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});

describe("errorMessage", () => {
  it("maps statuses to user-facing messages", () => {
    expect(errorMessage({ status: 413 })).toMatch(/too large/);
    expect(errorMessage({ status: 403 })).toMatch(/permission/);
    expect(errorMessage({ status: 400, data: { error: "Bad title" } })).toBe(
      "Bad title"
    );
    expect(errorMessage({ status: 400 })).toMatch(/rejected/);
    expect(
      errorMessage({ status: 409, data: { error: "Already attached" } })
    ).toBe("Already attached");
    expect(errorMessage({ status: 409 })).toMatch(/identical document/);
    expect(errorMessage(new Error("boom"))).toBe("boom");
  });
});

describe("uploadFiles", () => {
  it("sends one request per file and reports each file's state", async () => {
    const files = [file("a.md"), file("b.md"), file("c.md")];
    const send = jest.fn().mockResolvedValue(undefined);
    const states = {};
    await uploadFiles(files, send, (i, s) => (states[i] = s));
    expect(send).toHaveBeenCalledTimes(3);
    expect(Object.values(states).map((s) => s.status)).toEqual([
      "done",
      "done",
      "done",
    ]);
  });

  it("keeps successes when one file fails", async () => {
    const files = [file("a.md"), file("bad.md"), file("c.md")];
    const send = jest.fn(async (f) => {
      if (f.name === "bad.md")
        throw Object.assign(new Error("too large"), { status: 413 });
    });
    const states = {};
    await uploadFiles(files, send, (i, s) => (states[i] = s));
    expect(states[0].status).toBe("done");
    expect(states[1]).toEqual({
      status: "error",
      error: "The file is too large",
    });
    expect(states[2].status).toBe("done");
  });

  it("never exceeds the concurrency bound", async () => {
    let active = 0;
    let peak = 0;
    const send = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    };
    await uploadFiles(
      Array.from({ length: 10 }, (_, i) => file(`f${i}.md`)),
      send,
      () => {},
      3
    );
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it("resolves for an empty list", async () => {
    await expect(
      uploadFiles([], jest.fn(), jest.fn())
    ).resolves.toBeUndefined();
  });
});

describe("outcomeLabel", () => {
  it("describes what the server did", () => {
    expect(outcomeLabel("created")).toBe("Uploaded");
    expect(outcomeLabel(undefined)).toBe("Uploaded");
    expect(outcomeLabel("existing")).toBe("Already attached");
    expect(outcomeLabel("restored")).toBe("Restored from removed");
    expect(outcomeLabel("replaced")).toBe("Replaced existing document");
  });
});

describe("uploadFiles outcomes", () => {
  it("reports the server outcome for each finished file", async () => {
    const outcomes = ["created", "existing", "restored"];
    const send = jest.fn(async (f) => ({
      outcome: outcomes[Number(f.name[0])],
    }));
    const states = {};
    await uploadFiles(
      [file("0.md"), file("1.md"), file("2.md")],
      send,
      (i, s) => (states[i] = s)
    );
    expect(states[0]).toEqual({ status: "done", outcome: "created" });
    expect(states[1]).toEqual({ status: "done", outcome: "existing" });
    expect(states[2]).toEqual({ status: "done", outcome: "restored" });
  });
});

describe("findReplacements", () => {
  const existing = (over = {}) => ({
    attachmentId: "a1",
    title: "plan.md",
    sha256: "aaa",
    deletedAt: null,
    ...over,
  });

  it("flags a file whose name matches an active document with different content", async () => {
    const f = file("plan.md");
    const result = await findReplacements([f], [existing()], async () => "bbb");
    expect(result).toHaveLength(1);
    expect(result[0].file).toBe(f);
    expect(result[0].existing.attachmentId).toBe("a1");
  });

  it("does not flag identical content, which would change nothing", async () => {
    const result = await findReplacements(
      [file("plan.md")],
      [existing()],
      async () => "aaa"
    );
    expect(result).toEqual([]);
  });

  it("flags the file when the content cannot be hashed", async () => {
    const result = await findReplacements(
      [file("plan.md")],
      [existing()],
      async () => null
    );
    expect(result).toHaveLength(1);
  });

  it("ignores removed documents and other titles", async () => {
    const result = await findReplacements(
      [file("plan.md"), file("other.md")],
      [
        existing({ deletedAt: "2026-11-20T00:00:00Z" }),
        existing({ attachmentId: "a2", title: "Plan.md" }),
      ],
      async () => "bbb"
    );
    expect(result).toEqual([]);
  });

  it("compares titles exactly and tolerates no existing list", async () => {
    expect(
      await findReplacements([file("plan.md")], undefined, async () => "x")
    ).toEqual([]);
  });
});
