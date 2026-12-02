import {
  Close as CloseIcon,
  Delete as DeleteIcon,
  Description as DescriptionIcon,
  Download as DownloadIcon,
  Edit as EditIcon,
  InfoOutlined as InfoIcon,
  MoreVert as MoreIcon,
  Restore as RestoreIcon,
  VisibilityOutlined as ViewIcon,
  UploadFile as UploadFileIcon,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import React, { useEffect, useRef, useState } from "react";
import {
  downloadAttachment,
  useListAttachmentsQuery,
  useRemoveAttachmentMutation,
  useRestoreAttachmentMutation,
  useUpdateAttachmentMutation,
  useUploadAttachmentMutation,
} from "../../../../api/gram/attachments";
import { useGetConfigQuery } from "../../../../api/gram/config";
import { useCanManageDocument } from "../../../../hooks/useCanManageDocument";
import { useModelID } from "../../hooks/useModelID";
import { AttachmentViewer } from "./AttachmentViewer";
import {
  errorMessage,
  findReplacements,
  formatBytes,
  outcomeLabel,
  uploadFiles,
  validateFile,
} from "./attachmentsUpload";

const FILE_ACCEPT = ".md,.markdown,text/markdown";
const UNDO_VISIBLE_MS = 8000;
// How long the upload notification stays once every file has finished.
export const UPLOAD_NOTICE_VISIBLE_MS = 20000;

const isFinished = (u) =>
  u.status === "done" || u.status === "error" || u.status === "skipped";

function EditDialog({ attachment, modelId, onClose }) {
  const [title, setTitle] = useState(attachment.title);
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [update, { isLoading }] = useUpdateAttachmentMutation();
  const { data: config } = useGetConfigQuery();

  const pickFile = (e) => {
    const picked = e.target.files?.[0] ?? null;
    e.target.value = "";
    const problem = picked
      ? validateFile(picked, config?.documents?.maxFileSizeBytes)
      : null;
    setError(problem);
    setFile(problem ? null : picked);
  };

  const save = async () => {
    setError(null);
    try {
      await update({
        modelId,
        attachmentId: attachment.attachmentId,
        title,
        file: file ?? undefined,
      }).unwrap();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Edit document</DialogTitle>
      <DialogContent>
        {file && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Replacing the file overwrites this document in place. There is no
            version history, so the current content cannot be recovered.
          </Alert>
        )}
        <TextField
          autoFocus
          fullWidth
          margin="dense"
          label="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          inputProps={{ maxLength: 255 }}
        />
        <Box sx={{ mt: 2 }}>
          <Button component="label" startIcon={<UploadFileIcon />}>
            Replace file
            <input
              hidden
              type="file"
              accept={FILE_ACCEPT}
              onChange={pickFile}
              aria-label="Replacement Markdown file"
            />
          </Button>
          <Typography component="span" variant="body2" sx={{ ml: 1 }}>
            {file ? file.name : `Keeps ${attachment.filename}`}
          </Typography>
        </Box>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }} role="alert">
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          onClick={save}
          disabled={isLoading || title.trim().length === 0}
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ReplaceDialog({ replacements, onCancel, onSkip, onReplace }) {
  return (
    <Dialog open onClose={onCancel} fullWidth maxWidth="sm">
      <DialogTitle>Replace existing documents?</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 2 }}>
          {replacements.length === 1
            ? "A document with this title is already attached. Uploading overwrites its content."
            : "These documents have the same titles as documents already attached. Uploading overwrites their content."}{" "}
          There is no version history, so the current content cannot be
          recovered.
        </Alert>
        <Box component="ul" sx={{ m: 0, pl: 2 }}>
          {replacements.map(({ file, existing }) => (
            <li key={file.name}>
              <Typography variant="body2">
                <strong>{existing.title}</strong> (
                {formatBytes(existing.sizeBytes)}, added by {existing.createdBy}
                ) will be replaced by the selected file (
                {formatBytes(file.size)})
              </Typography>
            </li>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button onClick={onSkip}>Skip these</Button>
        <Button variant="contained" color="warning" onClick={onReplace}>
          Replace
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function UploadStatus({ uploads, onRetry, onDismiss }) {
  if (uploads.length === 0) return null;
  return (
    <Box
      role="status"
      aria-live="polite"
      data-testid="upload-notification"
      sx={{
        // Pinned to the bottom of the drawer, above the content that scrolls.
        position: "sticky",
        bottom: 0,
        mt: "auto",
        mx: -2,
        mb: -2,
        px: 2,
        py: 1,
        backgroundColor: "background.paper",
        borderTop: (theme) => `1px solid ${theme.palette.divider}`,
        boxShadow: "0 -2px 6px rgba(0,0,0,0.12)",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", mb: 0.5 }}>
        <Typography
          variant="subtitle2"
          component="h3"
          sx={{ flexGrow: 1, fontWeight: 600 }}
        >
          Uploads
        </Typography>
        <IconButton
          size="small"
          edge="end"
          aria-label="Close uploads notification"
          onClick={onDismiss}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>
      {uploads.map((u) => (
        <Box
          key={u.id}
          sx={{ display: "flex", alignItems: "center", gap: 1, fontSize: 13 }}
        >
          <span
            style={{
              flexGrow: 1,
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {u.file.name}
          </span>
          {u.status === "done" && <span>{outcomeLabel(u.outcome)}</span>}
          {u.status === "skipped" && <span>Skipped</span>}
          {(u.status === "uploading" || u.status === "pending") && (
            <span>{u.status === "uploading" ? "Uploading…" : "Waiting…"}</span>
          )}
          {u.status === "error" && (
            <>
              <span style={{ color: "#d32f2f" }}>{u.error}</span>
              {u.retryable && (
                <Button size="small" onClick={() => onRetry(u)}>
                  Retry
                </Button>
              )}
            </>
          )}
        </Box>
      ))}
    </Box>
  );
}

function Details({ attachment }) {
  return (
    <Box component="span" sx={{ display: "block" }}>
      <div>{attachment.filename}</div>
      <div>{formatBytes(attachment.sizeBytes)}</div>
      <div>Added by {attachment.createdBy}</div>
      <div>{new Date(attachment.createdAt).toLocaleString()}</div>
    </Box>
  );
}

function RowMenu({ attachment, onEdit, onRemove }) {
  const [anchor, setAnchor] = useState(null);
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton
        size="small"
        aria-label={`More actions for ${attachment.title}`}
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <MoreIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close}>
        <MenuItem
          onClick={() => {
            close();
            onEdit();
          }}
        >
          <ListItemIcon>
            <EditIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Edit</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            close();
            onRemove();
          }}
        >
          <ListItemIcon>
            <DeleteIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Remove</ListItemText>
        </MenuItem>
      </Menu>
    </>
  );
}

export function AttachmentsPanel() {
  const modelId = useModelID();
  const canManage = useCanManageDocument();
  const [showRemoved, setShowRemoved] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [uploads, setUploads] = useState([]);
  const [actionError, setActionError] = useState(null);
  const [undo, setUndo] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const inputRef = useRef(null);

  const { data: config } = useGetConfigQuery();
  const maxFileSizeBytes = config?.documents?.maxFileSizeBytes;

  const includeDeleted = canManage && showRemoved;
  const { data: attachments, isLoading } = useListAttachmentsQuery({
    modelId,
    includeDeleted,
  });
  const [upload] = useUploadAttachmentMutation();
  const [remove] = useRemoveAttachmentMutation();
  const [restore] = useRestoreAttachmentMutation();

  const setUpload = (id, patch) =>
    setUploads((prev) =>
      prev.map((u) => (u.id === id ? { ...u, ...patch } : u))
    );

  const send = (file) => upload({ modelId, file }).unwrap();

  // Upload each file as its own request so successes survive a failure.
  const startUploads = async (entries) => {
    await uploadFiles(
      entries.map((e) => e.file),
      send,
      (index, state) => {
        const e = entries[index];
        setUpload(e.id, { ...state, retryable: state.status === "error" });
      }
    );
  };

  const handleFiles = async (files) => {
    if (files.length === 0) return;
    const entries = files.map((file, i) => {
      const problem = validateFile(file, maxFileSizeBytes);
      return {
        id: `${Date.now()}-${i}-${file.name}`,
        file,
        status: problem ? "error" : "pending",
        error: problem,
        retryable: false,
      };
    });
    const valid = entries.filter((e) => e.status === "pending");

    // Warn before overwriting: a file whose name matches an existing
    // document's title replaces that document's content.
    const replacements = await findReplacements(
      valid.map((e) => e.file),
      attachments
    );
    if (replacements.length > 0) {
      setConfirm({ entries, replacements });
      return;
    }
    setUploads(entries);
    startUploads(valid);
  };

  const resolveConfirm = (choice) => {
    const { entries, replacements } = confirm;
    setConfirm(null);
    if (choice === "cancel") return;
    const replacing = new Set(replacements.map((r) => r.file));
    const next =
      choice === "skip"
        ? entries.map((e) =>
            replacing.has(e.file) ? { ...e, status: "skipped" } : e
          )
        : entries;
    setUploads(next);
    startUploads(next.filter((e) => e.status === "pending"));
  };

  const onFilesChosen = (e) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    handleFiles(files);
  };

  // Retry sends only the failed file, so completed uploads are not repeated.
  const retry = (entry) => {
    setUpload(entry.id, { status: "pending", error: null });
    startUploads([entry]);
  };

  const act = async (fn) => {
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(errorMessage(e));
    }
  };

  const removeWithUndo = (a) =>
    act(async () => {
      await remove({ modelId, attachmentId: a.attachmentId }).unwrap();
      setUndo({ attachmentId: a.attachmentId, title: a.title });
    });

  const undoRemove = () => {
    const pending = undo;
    setUndo(null);
    if (!pending) return;
    act(() =>
      restore({ modelId, attachmentId: pending.attachmentId }).unwrap()
    );
  };

  // Once every file has finished, hide the notification after a while. Starting
  // a new upload or a retry changes `uploads` and so restarts the countdown.
  useEffect(() => {
    if (uploads.length === 0 || !uploads.every(isFinished)) return undefined;
    const timer = setTimeout(() => setUploads([]), UPLOAD_NOTICE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [uploads]);

  const dropProps = canManage
    ? {
        onDragOver: (e) => {
          e.preventDefault();
          setDragging(true);
        },
        onDragLeave: () => setDragging(false),
        onDrop: (e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(Array.from(e.dataTransfer?.files ?? []));
        },
      }
    : {};

  const rows = attachments ?? [];

  return (
    <Box
      sx={{
        padding: "16px",
        minHeight: "100%",
        display: "flex",
        flexDirection: "column",
        outline: dragging ? "2px dashed #1976d2" : "none",
        outlineOffset: "-8px",
      }}
      {...dropProps}
    >
      {canManage ? (
        <Box sx={{ mb: 1 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Button
              variant="outlined"
              size="small"
              startIcon={<UploadFileIcon />}
              onClick={() => inputRef.current?.click()}
            >
              Add documents
            </Button>
            <input
              ref={inputRef}
              hidden
              multiple
              type="file"
              accept={FILE_ACCEPT}
              onChange={onFilesChosen}
              aria-label="Markdown files to attach"
            />
            <FormControlLabel
              sx={{ ml: "auto" }}
              control={
                <Switch
                  size="small"
                  checked={showRemoved}
                  onChange={(e) => setShowRemoved(e.target.checked)}
                />
              }
              label={<Typography variant="body2">Show removed</Typography>}
            />
          </Box>
          <Typography variant="caption" color="text.secondary">
            Drop or choose Markdown files (.md)
            {maxFileSizeBytes
              ? `, up to ${formatBytes(maxFileSizeBytes)} each`
              : ""}
            . A file named like an existing document replaces it.
          </Typography>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Adding or changing documents requires write access to this model.
        </Typography>
      )}

      {actionError && (
        <Alert
          severity="error"
          role="alert"
          sx={{ mb: 1 }}
          onClose={() => setActionError(null)}
        >
          {actionError}
        </Alert>
      )}

      {!isLoading && rows.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No documents attached to this model.
        </Typography>
      )}

      <Box component="ul" sx={{ listStyle: "none", p: 0, m: 0 }}>
        {rows.map((a) => {
          const removed = Boolean(a.deletedAt);
          return (
            <Box
              component="li"
              key={`document-${a.attachmentId}`}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 0.5,
                py: 0.5,
                opacity: removed ? 0.6 : 1,
              }}
            >
              <DescriptionIcon
                sx={{ fontSize: 20, color: "text.secondary", mr: 0.5 }}
                aria-hidden
              />
              <Typography
                variant="body2"
                noWrap
                title={a.title}
                sx={{ flexGrow: 1, minWidth: 0 }}
              >
                {a.title}
                {removed && " (removed)"}
              </Typography>
              <Tooltip title={<Details attachment={a} />}>
                <IconButton size="small" aria-label={`Details for ${a.title}`}>
                  <InfoIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              {!removed && (
                <Tooltip title="View">
                  <IconButton
                    size="small"
                    aria-label={`View ${a.title}`}
                    onClick={() => setViewing(a)}
                  >
                    <ViewIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {!removed && (
                <Tooltip title="Download">
                  <IconButton
                    size="small"
                    aria-label={`Download ${a.title}`}
                    onClick={() =>
                      act(() =>
                        downloadAttachment({
                          modelId,
                          attachmentId: a.attachmentId,
                          filename: a.filename,
                        })
                      )
                    }
                  >
                    <DownloadIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {canManage && !removed && (
                <RowMenu
                  attachment={a}
                  onEdit={() => setEditing(a)}
                  onRemove={() => removeWithUndo(a)}
                />
              )}
              {canManage && removed && (
                <Tooltip title="Restore">
                  <IconButton
                    size="small"
                    aria-label={`Restore ${a.title}`}
                    onClick={() =>
                      act(() =>
                        restore({
                          modelId,
                          attachmentId: a.attachmentId,
                        }).unwrap()
                      )
                    }
                  >
                    <RestoreIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Box>
          );
        })}
      </Box>

      <UploadStatus
        uploads={uploads}
        onRetry={retry}
        onDismiss={() => setUploads([])}
      />

      {viewing && (
        <AttachmentViewer
          attachment={viewing}
          modelId={modelId}
          canManage={canManage}
          onClose={() => setViewing(null)}
        />
      )}

      {confirm && (
        <ReplaceDialog
          replacements={confirm.replacements}
          onCancel={() => resolveConfirm("cancel")}
          onSkip={() => resolveConfirm("skip")}
          onReplace={() => resolveConfirm("replace")}
        />
      )}

      {editing && (
        <EditDialog
          attachment={editing}
          modelId={modelId}
          onClose={() => setEditing(null)}
        />
      )}

      <Snackbar
        open={Boolean(undo)}
        autoHideDuration={UNDO_VISIBLE_MS}
        onClose={(_, reason) => reason !== "clickaway" && setUndo(null)}
        message={undo ? `Removed “${undo.title}”` : ""}
        action={
          <Button color="inherit" size="small" onClick={undoRemove}>
            Undo
          </Button>
        }
      />
    </Box>
  );
}
