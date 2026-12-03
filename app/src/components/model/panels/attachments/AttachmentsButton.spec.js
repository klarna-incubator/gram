import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { MockTheme } from "../../../../MockTheme";
import { AttachmentsButton } from "./AttachmentsButton";

let mockAttachments = [];

jest.mock("../../../../api/gram/attachments", () => ({
  useListAttachmentsQuery: () => ({ data: mockAttachments, isLoading: false }),
  useUploadAttachmentMutation: () => [jest.fn(), {}],
  useRemoveAttachmentMutation: () => [jest.fn(), {}],
  useRestoreAttachmentMutation: () => [jest.fn(), {}],
  useUpdateAttachmentMutation: () => [jest.fn(), {}],
  downloadAttachment: jest.fn(),
  fetchAttachmentText: jest.fn(),
}));
jest.mock("../../../../api/gram/config", () => ({
  useGetConfigQuery: () => ({ data: {} }),
}));
jest.mock("../../../../hooks/useCanManageDocument", () => ({
  useCanManageDocument: () => true,
}));
jest.mock("../../hooks/useModelID", () => ({ useModelID: () => "model-1" }));

const doc = (n) => ({
  attachmentId: `a${n}`,
  title: `Doc ${n}`,
  filename: `d${n}.md`,
  sizeBytes: 10,
  createdBy: "alice",
  createdAt: "2026-11-20T10:00:00Z",
  deletedAt: null,
});

afterEach(cleanup);

const renderButton = () =>
  render(
    <MockTheme>
      <AttachmentsButton />
    </MockTheme>
  );

describe("AttachmentsButton", () => {
  it("shows the number of active documents in its accessible name", () => {
    mockAttachments = [doc(1), doc(2), doc(3)];
    renderButton();
    expect(screen.getByLabelText("Attachments (3)")).toBeTruthy();
  });

  it("opens a model-level drawer with the documents, and closes it", async () => {
    mockAttachments = [doc(1)];
    renderButton();
    expect(screen.queryByText("Doc 1")).toBeNull();

    fireEvent.click(screen.getByLabelText("Attachments (1)"));
    expect(await screen.findByText("Doc 1")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Attachments" })).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Close attachments"));
    await waitFor(() => expect(screen.queryByText("Doc 1")).toBeNull());
  });
});
