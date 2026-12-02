import busboy from "busboy";
import { InvalidInputError } from "@gram/core/dist/util/errors.js";
import { Request } from "express";
import { PayloadTooLargeError } from "../../../../util/httpErrors.js";

/** Bytes allowed for multipart framing and the non-file fields. */
export const MULTIPART_OVERHEAD_BYTES = 16 * 1024;
const MAX_TITLE_FIELD_BYTES = 4 * 1024;
const MARKDOWN_EXTENSIONS = [".md", ".markdown"];

export interface ParsedUpload {
  title?: string;
  file?: { filename: string; content: Buffer };
}

export function isMultipart(req: Request): boolean {
  return /^multipart\/form-data/i.test(req.headers["content-type"] ?? "");
}

/**
 * Parse one multipart request with strict bounds: a single file part, at most
 * a `title` field, a file size cap enforced while receiving, and capped part,
 * field and header counts. Anything else is rejected rather than ignored.
 *
 * Throws PayloadTooLargeError (413) on size overflow and InvalidInputError
 * (400) on invalid structure, text or type.
 */
export function parseUpload(
  req: Request,
  maxFileSizeBytes: number
): Promise<ParsedUpload> {
  const declared = Number(req.headers["content-length"]);
  if (
    Number.isFinite(declared) &&
    declared > maxFileSizeBytes + MULTIPART_OVERHEAD_BYTES
  ) {
    return Promise.reject(
      new PayloadTooLargeError(
        `Upload exceeds the maximum size of ${maxFileSizeBytes} bytes`
      )
    );
  }

  return new Promise((resolve, reject) => {
    let bb: busboy.Busboy;
    try {
      bb = busboy({
        headers: req.headers,
        // Browsers and curl send UTF-8 filenames; busboy defaults to latin1.
        defParamCharset: "utf8",
        limits: {
          // busboy emits `limit` on *reaching* fileSize, so allow one extra byte:
          // a file of exactly maxFileSizeBytes is valid, and buffering stops at max+1.
          fileSize: maxFileSizeBytes + 1,
          files: 1,
          fields: 1,
          // A valid request has at most two parts (file + title). busboy emits
          // partsLimit upon *reaching* the limit, so allow one more as a backstop.
          parts: 3,
          fieldSize: MAX_TITLE_FIELD_BYTES,
          headerPairs: 20,
        },
      });
    } catch (e) {
      reject(new InvalidInputError("Invalid multipart request"));
      return;
    }

    const result: ParsedUpload = {};
    let failure: Error | undefined;
    const chunks: Buffer[] = [];
    let filename = "";

    const fail = (err: Error) => {
      if (failure) return;
      failure = err;
      // Stop reading the rest of the body as soon as the request is doomed.
      req.unpipe(bb);
      req.resume();
      reject(err);
    };

    bb.on("field", (name, value, info) => {
      if (name !== "title") {
        return fail(new InvalidInputError(`Unexpected field "${name}"`));
      }
      if (info.valueTruncated) {
        return fail(new InvalidInputError("Title is too long"));
      }
      result.title = value;
    });

    bb.on("file", (name, stream, info) => {
      if (name !== "file") {
        stream.resume();
        return fail(new InvalidInputError(`Unexpected file field "${name}"`));
      }
      filename = info.filename ?? "";
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("limit", () =>
        fail(
          new PayloadTooLargeError(
            `File exceeds the maximum size of ${maxFileSizeBytes} bytes`
          )
        )
      );
    });

    bb.on("partsLimit", () => fail(new InvalidInputError("Too many parts")));
    bb.on("filesLimit", () =>
      fail(new InvalidInputError("Only one file per request is allowed"))
    );
    bb.on("fieldsLimit", () => fail(new InvalidInputError("Too many fields")));
    bb.on("error", (err) =>
      fail(new InvalidInputError(`Invalid multipart request: ${err}`))
    );

    bb.on("close", () => {
      if (failure) return;
      try {
        if (chunks.length > 0 || filename) {
          result.file = validateMarkdownFile(filename, Buffer.concat(chunks));
        }
        resolve(result);
      } catch (e) {
        reject(e);
      }
    });

    req.pipe(bb);
  });
}

/**
 * Accept Markdown by extension and by content being valid UTF-8, rather than
 * trusting the browser-supplied MIME type.
 */
export function validateMarkdownFile(filename: string, content: Buffer) {
  const lower = filename.toLowerCase();
  if (!MARKDOWN_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    throw new InvalidInputError(
      "Only Markdown files (.md, .markdown) are supported"
    );
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new InvalidInputError("File must be valid UTF-8 text");
  }
  return { filename, content };
}
