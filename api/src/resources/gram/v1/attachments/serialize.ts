import { AttachmentMetadata } from "@gram/core/dist/data/documents/Document.js";

/**
 * API representation of an attachment: metadata only, never document bytes.
 */
export function serializeAttachment(meta: AttachmentMetadata) {
  return {
    ...meta,
    downloadPath: `/api/v1/models/${meta.modelId}/attachments/${meta.attachmentId}/content`,
  };
}
