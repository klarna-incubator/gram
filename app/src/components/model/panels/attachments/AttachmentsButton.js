import { AttachFile as AttachFileIcon } from "@mui/icons-material";
import { Badge, ToggleButton, Tooltip } from "@mui/material";
import React, { useState } from "react";
import { useListAttachmentsQuery } from "../../../../api/gram/attachments";
import { useModelID } from "../../hooks/useModelID";
import { AttachmentsDrawer } from "./AttachmentsDrawer";

/**
 * Toolbar button that opens the model-level attachments drawer, with a count
 * of active documents. Must be rendered inside a ToggleButtonGroup.
 */
export function AttachmentsButton({ className, size, color }) {
  const modelId = useModelID();
  const [open, setOpen] = useState(false);
  const { data } = useListAttachmentsQuery({ modelId, includeDeleted: false });
  const count = data?.length ?? 0;

  return (
    <>
      <ToggleButton
        className={className}
        size={size}
        color={color}
        value="attachments"
        selected={open}
        aria-label={`Attachments (${count})`}
        onClick={() => setOpen(true)}
      >
        <Tooltip title="Attachments">
          <Badge badgeContent={count} color="primary" max={99}>
            <AttachFileIcon />
          </Badge>
        </Tooltip>
      </ToggleButton>
      <AttachmentsDrawer open={open} onClose={() => setOpen(false)} />
    </>
  );
}
