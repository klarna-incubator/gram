import { DataAccessLayer } from "@gram/core/dist/data/dal.js";
import express from "express";
import {
  downloadAttachment,
  listAttachments,
  removeAttachment,
  restoreAttachment,
  updateAttachment,
  uploadAttachment,
} from "./handlers.js";

/**
 * Mounted at /models/:id/attachments. Register the specific sub-paths before
 * the bare :attachmentId routes.
 */
export function attachmentsRouter(dal: DataAccessLayer): express.Router {
  const router = express.Router({ mergeParams: true });
  router.get("/", listAttachments(dal));
  router.post("/", uploadAttachment(dal));
  router.get("/:attachmentId/content", downloadAttachment(dal));
  router.post("/:attachmentId/restore", restoreAttachment(dal));
  router.patch("/:attachmentId", updateAttachment(dal));
  router.delete("/:attachmentId", removeAttachment(dal));
  return router;
}
