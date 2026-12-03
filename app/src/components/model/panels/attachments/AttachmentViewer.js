import { Close as CloseIcon } from "@mui/icons-material";
import {
  Alert,
  Box,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Typography,
} from "@mui/material";
import React, { useEffect, useMemo, useState } from "react";
import { fetchAttachmentText } from "../../../../api/gram/attachments";
import { renderMarkdown } from "./markdown";

const contentSx = {
  overflowWrap: "anywhere",
  "& h1, & h2, & h3, & h4": { mt: 2, mb: 1, lineHeight: 1.25 },
  "& h1": { fontSize: "1.6rem" },
  "& h2": { fontSize: "1.35rem" },
  "& h3": { fontSize: "1.15rem" },
  "& p, & ul, & ol, & blockquote, & pre, & table": { my: 1 },
  "& code": {
    fontFamily: "monospace",
    backgroundColor: "action.hover",
    px: 0.5,
    borderRadius: "3px",
  },
  "& pre": {
    overflow: "auto",
    p: 1.5,
    backgroundColor: "action.hover",
    borderRadius: "4px",
  },
  "& pre code": { backgroundColor: "transparent", p: 0 },
  "& blockquote": {
    pl: 2,
    ml: 0,
    borderLeft: "4px solid",
    borderColor: "divider",
    color: "text.secondary",
  },
  "& table": { borderCollapse: "collapse" },
  "& th, & td": { border: "1px solid", borderColor: "divider", px: 1, py: 0.5 },
  "& a": { color: "primary.main" },
};

/**
 * What to tell the user about changing a document they are viewing. Uploads
 * replace the document whose title equals the file name, which is only
 * possible from the UI while the title still equals the filename.
 */
export function editingHint(attachment, canManage) {
  if (!canManage) {
    return "This is a read-only view. Changing documents requires write access to this model.";
  }
  if (attachment.title === attachment.filename) {
    return `This is a read-only view. To change this document, upload a file named “${attachment.filename}”: it replaces the content shown here, and there is no version history.`;
  }
  return "This is a read-only view. To change this document, use Edit and choose Replace file; there is no version history.";
}

/**
 * Read-only Markdown viewer in a modal. The content is untrusted and is
 * sanitized before rendering.
 */
export function AttachmentViewer({ attachment, modelId, canManage, onClose }) {
  const [state, setState] = useState({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    fetchAttachmentText({ modelId, attachmentId: attachment.attachmentId })
      .then((text) => !cancelled && setState({ status: "ready", text }))
      .catch(
        (e) =>
          !cancelled &&
          setState({
            status: "error",
            message: e?.message || "Could not load the document",
          })
      );
    return () => {
      cancelled = true;
    };
  }, [modelId, attachment.attachmentId]);

  const html = useMemo(
    () => (state.status === "ready" ? renderMarkdown(state.text) : ""),
    [state]
  );

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="md"
      scroll="paper"
      aria-labelledby="attachment-viewer-title"
    >
      <DialogTitle
        id="attachment-viewer-title"
        sx={{ display: "flex", alignItems: "center", pr: 1 }}
      >
        <Box component="span" sx={{ flexGrow: 1, overflowWrap: "anywhere" }}>
          {attachment.title}
        </Box>
        <IconButton aria-label="Close viewer" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2 }}>
          {editingHint(attachment, canManage)}
        </Alert>
        {state.status === "loading" && (
          <Box sx={{ display: "flex", justifyContent: "center", p: 3 }}>
            <CircularProgress aria-label="Loading document" />
          </Box>
        )}
        {state.status === "error" && (
          <Alert severity="error" role="alert">
            {state.message}
          </Alert>
        )}
        {state.status === "ready" && (
          <>
            <Box
              data-testid="markdown-content"
              sx={contentSx}
              // Sanitized by renderMarkdown (DOMPurify, no images, http(s) links only).
              dangerouslySetInnerHTML={{ __html: html }}
            />
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 2 }}
            >
              Document content is user-supplied. Links open in a new tab.
            </Typography>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
