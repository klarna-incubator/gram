export const MAX_CONCURRENT_UPLOADS = 3;

const MARKDOWN = /\.(md|markdown)$/i;

/**
 * Check a file before sending it. Returns an error message or null. The server
 * still validates everything; this only saves a round trip.
 */
export function validateFile(file, maxFileSizeBytes) {
  if (!MARKDOWN.test(file.name)) {
    return "Only Markdown files (.md, .markdown) are supported";
  }
  if (file.size === 0) {
    return "The file is empty";
  }
  if (maxFileSizeBytes && file.size > maxFileSizeBytes) {
    return `The file is larger than ${formatBytes(maxFileSizeBytes)}`;
  }
  return null;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Run one request per file with bounded concurrency. `send(file)` performs one
 * upload and resolves or rejects. `onUpdate(index, state)` reports each file's
 * progress ("pending" | "uploading" | "done" | "error"; "done" carries the
 * server's `outcome`), keeping successes when
 * others fail. Resolves once every file has finished; never rejects.
 */
export async function uploadFiles(
  files,
  send,
  onUpdate,
  concurrency = MAX_CONCURRENT_UPLOADS
) {
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const index = next++;
      onUpdate(index, { status: "uploading" });
      try {
        const result = await send(files[index]);
        onUpdate(index, { status: "done", outcome: result?.outcome });
      } catch (e) {
        onUpdate(index, { status: "error", error: errorMessage(e) });
      }
    }
  };
  files.forEach((_, i) => onUpdate(i, { status: "pending" }));
  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length) }, worker)
  );
}

/**
 * SHA-256 of a file as lowercase hex, or null where the browser has no
 * Web Crypto (callers then treat the content as different).
 */
export async function sha256Hex(file) {
  const subtle = window.crypto?.subtle;
  if (!subtle || typeof file.arrayBuffer !== "function") return null;
  const digest = await subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Which files would overwrite an existing document? A file replaces the active
 * document whose title equals the file name (the title an upload defaults to)
 * unless the content is identical, in which case nothing changes and no warning
 * is needed. Returns [{ file, existing }].
 */
export async function findReplacements(files, attachments, hash = sha256Hex) {
  const active = (attachments ?? []).filter((a) => !a.deletedAt);
  const replacements = [];
  for (const file of files) {
    const existing = active.find((a) => a.title === file.name);
    if (!existing) continue;
    const digest = await hash(file);
    if (digest && digest === existing.sha256) continue;
    replacements.push({ file, existing });
  }
  return replacements;
}

/** Label for a finished upload, by what the server did with it. */
export function outcomeLabel(outcome) {
  if (outcome === "replaced") return "Replaced existing document";
  if (outcome === "existing") return "Already attached";
  if (outcome === "restored") return "Restored from removed";
  return "Uploaded";
}

export function errorMessage(e) {
  const status = e?.status ?? e?.originalStatus;
  if (status === 413) return "The file is too large";
  if (status === 409) {
    const detail = e?.data?.error;
    return typeof detail === "string"
      ? detail
      : "An identical document is already attached to this model";
  }
  if (status === 403)
    return "You do not have permission to change documents on this model";
  if (status === 400) {
    const detail = e?.data?.error;
    return typeof detail === "string" ? detail : "The file was rejected";
  }
  return e?.message || "Upload failed";
}
