import { Close as CloseIcon } from "@mui/icons-material";
import { Box, Drawer, IconButton, Typography } from "@mui/material";
import React from "react";
import { AttachmentsPanel } from "./AttachmentsPanel";

export const ATTACHMENTS_DRAWER_WIDTH = 420;

/**
 * Model-level drawer for documents. It does not depend on which diagram
 * component is selected, so it stays open while the user works on the diagram.
 */
export function AttachmentsDrawer({ open, onClose }) {
  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{
        sx: {
          width: { xs: "100vw", sm: ATTACHMENTS_DRAWER_WIDTH },
          maxWidth: "100vw",
        },
        "aria-label": "Attachments",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          px: 2,
          py: 1,
          borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
        }}
      >
        <Typography variant="h6" component="h2" sx={{ flexGrow: 1 }}>
          Attachments
        </Typography>
        <IconButton aria-label="Close attachments" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Box>
      <Box sx={{ overflow: "auto", flexGrow: 1 }}>
        <AttachmentsPanel />
      </Box>
    </Drawer>
  );
}
