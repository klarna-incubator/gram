import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import React from "react";
import { MockTheme } from "../../../../MockTheme";
import { AttachmentsPanel } from "./AttachmentsPanel";

const mockUpload = jest.fn();
const mockRemove = jest.fn();
const mockRestore = jest.fn();
const mockUpdate = jest.fn();
let mockCanManage = true;
let mockAttachments = [];
const mockListArgs = [];

const unwrapOk = (v) => ({ unwrap: () => Promise.resolve(v) });

jest.mock("../../../../api/gram/attachments", () => ({
  useListAttachmentsQuery: (args) => {
    mockListArgs.push(args);
    return { data: mockAttachments, isLoading: false };
  },
  useUploadAttachmentMutation: () => [(args) => mockUpload(args), {}],
  useRemoveAttachmentMutation: () => [(args) => mockRemove(args), {}],
  useRestoreAttachmentMutation: () => [(args) => mockRestore(args), {}],
  useUpdateAttachmentMutation: () => [(args) => mockUpdate(args), {}],
  downloadAttachment: jest.fn(),
  fetchAttachmentText: jest.fn(() => Promise.resolve("# Doc body")),
}));

jest.mock("../../../../api/gram/config", () => ({
  useGetConfigQuery: () => ({
    data: { documents: { maxFileSizeBytes: 1000 } },
  }),
}));

jest.mock("../../../../hooks/useCanManageDocument", () => ({
  useCanManageDocument: () => mockCanManage,
}));

jest.mock("../../hooks/useModelID", () => ({ useModelID: () => "model-1" }));

const att = (over = {}) => ({
  attachmentId: "a1",
  documentId: "d1",
  modelId: "model-1",
  title: "Threat notes",
  filename: "notes.md",
  sizeBytes: 2048,
  createdBy: "alice",
  createdAt: "2026-11-20T10:00:00Z",
  deletedAt: null,
  ...over,
});

const renderTab = () =>
  render(
    <MockTheme>
      <AttachmentsPanel />
    </MockTheme>
  );

const chooseFiles = (files) => {
  const input = screen.getByLabelText("Markdown files to attach");
  fireEvent.change(input, { target: { files } });
};

const md = (name, size = 10) => {
  const f = new File(["x".repeat(size)], name, { type: "text/markdown" });
  return f;
};

beforeEach(() => {
  mockCanManage = true;
  mockAttachments = [att()];
  mockListArgs.length = 0;
  mockUpload
    .mockReset()
    .mockImplementation(() => unwrapOk({ outcome: "created" }));
  mockRemove.mockReset().mockImplementation(() => unwrapOk());
  mockRestore.mockReset().mockImplementation(() => unwrapOk());
  mockUpdate.mockReset().mockImplementation(() => unwrapOk({}));
});

afterEach(cleanup);

const openMenu = (title = "Threat notes") =>
  fireEvent.click(screen.getByLabelText(`More actions for ${title}`));

describe("AttachmentsPanel", () => {
  it("lists documents, newest first as the server orders them", () => {
    mockAttachments = [
      att({ attachmentId: "a2", title: "Newer" }),
      att({ attachmentId: "a1", title: "Older" }),
    ];
    renderTab();
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toMatch(/Newer/);
    expect(items[1]).toMatch(/Older/);
  });

  it("opens the read-only viewer from a View button, for read-only users too", async () => {
    mockCanManage = false;
    renderTab();
    fireEvent.click(screen.getByLabelText("View Threat notes"));
    const content = await screen.findByTestId("markdown-content");
    expect(content.querySelector("h1").textContent).toBe("Doc body");
    expect(
      within(screen.getByRole("dialog")).getByText(
        /requires write access to this model/
      )
    ).toBeTruthy();
  });

  it("does not offer View for removed documents", () => {
    mockAttachments = [att({ deletedAt: "2026-11-21T10:00:00Z" })];
    renderTab();
    expect(screen.queryByLabelText("View Threat notes")).toBeNull();
  });

  it("keeps metadata out of the row and shows it in an info tooltip", async () => {
    renderTab();
    expect(screen.queryByText(/notes\.md/)).toBeNull();
    fireEvent.mouseOver(screen.getByLabelText("Details for Threat notes"));
    expect(await screen.findByText(/Added by alice/)).toBeTruthy();
    expect(screen.getByText("notes.md")).toBeTruthy();
    expect(screen.getByText("2.0 KB")).toBeTruthy();
  });

  it("shows an empty state", () => {
    mockAttachments = [];
    renderTab();
    expect(screen.getByText(/No documents attached/)).toBeTruthy();
  });

  it("offers download but no mutation controls, and says why, without ManageDocument", () => {
    mockCanManage = false;
    renderTab();
    expect(screen.getByLabelText("Download Threat notes")).toBeTruthy();
    expect(
      screen.getByText(/requires write access to this model/)
    ).toBeTruthy();
    expect(screen.queryByText("Add documents")).toBeNull();
    expect(screen.queryByLabelText("More actions for Threat notes")).toBeNull();
    expect(screen.queryByText("Show removed")).toBeNull();
    // Never asks for removed items without the permission.
    expect(mockListArgs.every((a) => a.includeDeleted === false)).toBe(true);
  });

  it("shows accessible controls, with edit and remove in an overflow menu", () => {
    renderTab();
    expect(screen.getByText("Add documents")).toBeTruthy();
    expect(screen.getByLabelText("Markdown files to attach")).toBeTruthy();
    expect(screen.queryByText(/requires write access/)).toBeNull();
    expect(screen.queryByLabelText("Edit Threat notes")).toBeNull();
    openMenu();
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Edit")).toBeTruthy();
    expect(within(menu).getByText("Remove")).toBeTruthy();
  });

  it("states the accepted format and size up front", () => {
    renderTab();
    expect(
      screen.getByText(
        /Drop or choose Markdown files \(\.md\), up to 1000 B each/
      )
    ).toBeTruthy();
  });

  it("removes a document and offers Undo, which restores it", async () => {
    renderTab();
    openMenu();
    fireEvent.click(within(screen.getByRole("menu")).getByText("Remove"));
    await waitFor(() =>
      expect(mockRemove).toHaveBeenCalledWith({
        modelId: "model-1",
        attachmentId: "a1",
      })
    );
    expect(await screen.findByText(/Removed “Threat notes”/)).toBeTruthy();
    expect(mockRestore).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() =>
      expect(mockRestore).toHaveBeenCalledWith({
        modelId: "model-1",
        attachmentId: "a1",
      })
    );
  });

  it("does not show Undo when the removal fails", async () => {
    mockRemove.mockImplementation(() => ({
      unwrap: () => Promise.reject({ status: 403 }),
    }));
    renderTab();
    openMenu();
    fireEvent.click(within(screen.getByRole("menu")).getByText("Remove"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/permission/)
    );
    expect(screen.queryByText("Undo")).toBeNull();
  });

  it("shows removed documents when toggled", () => {
    renderTab();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(mockListArgs.some((a) => a.includeDeleted === true)).toBe(true);
  });

  it("restores a removed document", async () => {
    mockAttachments = [att({ deletedAt: "2026-11-21T10:00:00Z" })];
    renderTab();
    expect(screen.getByText(/\(removed\)/)).toBeTruthy();
    expect(screen.queryByLabelText("Download Threat notes")).toBeNull();
    expect(screen.queryByLabelText("More actions for Threat notes")).toBeNull();
    fireEvent.click(screen.getByLabelText("Restore Threat notes"));
    await waitFor(() =>
      expect(mockRestore).toHaveBeenCalledWith({
        modelId: "model-1",
        attachmentId: "a1",
      })
    );
  });

  it("uploads several files as separate requests", async () => {
    renderTab();
    await act(async () => chooseFiles([md("a.md"), md("b.md")]));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
    expect(mockUpload.mock.calls.map(([a]) => a.file.name).sort()).toEqual([
      "a.md",
      "b.md",
    ]);
    expect(mockUpload.mock.calls.every(([a]) => a.modelId === "model-1")).toBe(
      true
    );
  });

  it("tells the user when a file was already attached or was restored, not 'Uploaded'", async () => {
    mockUpload.mockImplementation(({ file }) =>
      unwrapOk({
        outcome: file.name === "same.md" ? "existing" : "restored",
      })
    );
    renderTab();
    await act(async () => chooseFiles([md("same.md"), md("back.md")]));
    await waitFor(() =>
      expect(screen.getByText("Already attached")).toBeTruthy()
    );
    expect(screen.getByText("Restored from removed")).toBeTruthy();
    expect(screen.queryByText("Uploaded")).toBeNull();
  });

  it("shows the server's message when an edit would duplicate another document", async () => {
    mockUpdate.mockImplementation(() => ({
      unwrap: () =>
        Promise.reject({
          status: 409,
          data: {
            error:
              "An identical document (same title and content) is already attached to this model",
          },
        }),
    }));
    renderTab();
    openMenu();
    fireEvent.click(within(screen.getByRole("menu")).getByText("Edit"));
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Plan" },
    });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/already attached/)
    );
  });

  describe("replacing a document with the same title", () => {
    beforeEach(() => {
      mockAttachments = [att({ title: "notes.md", filename: "notes.md" })];
    });

    it("warns before uploading a file named like an existing document, and uploads nothing yet", async () => {
      renderTab();
      await act(async () => chooseFiles([md("notes.md")]));
      expect(
        await screen.findByText("Replace existing documents?")
      ).toBeTruthy();
      expect(screen.getByText(/overwrites its content/)).toBeTruthy();
      expect(screen.getByText(/no version history/)).toBeTruthy();
      expect(mockUpload).not.toHaveBeenCalled();
    });

    it("uploads nothing when the user cancels", async () => {
      renderTab();
      await act(async () => chooseFiles([md("notes.md"), md("fresh.md")]));
      fireEvent.click(await screen.findByText("Cancel"));
      await waitFor(() =>
        expect(screen.queryByText("Replace existing documents?")).toBeNull()
      );
      expect(mockUpload).not.toHaveBeenCalled();
    });

    it("replaces when confirmed, and reports the replacement", async () => {
      mockUpload.mockImplementation(() => unwrapOk({ outcome: "replaced" }));
      renderTab();
      await act(async () => chooseFiles([md("notes.md")]));
      await act(async () =>
        fireEvent.click(await screen.findByText("Replace"))
      );
      await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
      expect(mockUpload.mock.calls[0][0].file.name).toBe("notes.md");
      expect(
        await screen.findByText("Replaced existing document")
      ).toBeTruthy();
    });

    it("can skip the conflicting files and upload the others", async () => {
      renderTab();
      await act(async () => chooseFiles([md("notes.md"), md("fresh.md")]));
      await act(async () =>
        fireEvent.click(await screen.findByText("Skip these"))
      );
      await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
      expect(mockUpload.mock.calls[0][0].file.name).toBe("fresh.md");
      expect(screen.getByText("Skipped")).toBeTruthy();
    });

    it("does not warn for a name that matches no document", async () => {
      renderTab();
      await act(async () => chooseFiles([md("fresh.md")]));
      await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Replace existing documents?")).toBeNull();
    });

    it("does not warn about a removed document with the same title", async () => {
      mockAttachments = [
        att({ title: "notes.md", deletedAt: "2026-11-21T10:00:00Z" }),
      ];
      renderTab();
      await act(async () => chooseFiles([md("notes.md")]));
      await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Replace existing documents?")).toBeNull();
    });

    it("warns for files dropped onto the panel too", async () => {
      const { container } = renderTab();
      const target = container.firstChild.firstChild;
      await act(async () => {
        fireEvent.drop(target, { dataTransfer: { files: [md("notes.md")] } });
      });
      expect(
        await screen.findByText("Replace existing documents?")
      ).toBeTruthy();
      expect(mockUpload).not.toHaveBeenCalled();
    });
  });

  describe("upload notification", () => {
    afterEach(() => jest.useRealTimers());

    it("sits at the bottom of the panel, after the document list", async () => {
      renderTab();
      await act(async () => chooseFiles([md("fresh.md")]));
      const notice = await screen.findByTestId("upload-notification");
      const list = screen.getByRole("list");
      expect(
        list.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(notice.textContent).toContain("fresh.md");
      expect(notice.textContent).toContain("Uploaded");
    });

    it("disappears 20 seconds after every file has finished", async () => {
      jest.useFakeTimers();
      renderTab();
      await act(async () => chooseFiles([md("fresh.md")]));
      expect(screen.getByTestId("upload-notification")).toBeTruthy();

      act(() => jest.advanceTimersByTime(19999));
      expect(screen.getByTestId("upload-notification")).toBeTruthy();

      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByTestId("upload-notification")).toBeNull();
    });

    it("also clears failed uploads after 20 seconds", async () => {
      jest.useFakeTimers();
      mockUpload.mockImplementation(() => ({
        unwrap: () => Promise.reject({ status: 413 }),
      }));
      renderTab();
      await act(async () => chooseFiles([md("big.md")]));
      expect(screen.getByText("The file is too large")).toBeTruthy();

      act(() => jest.advanceTimersByTime(20000));
      expect(screen.queryByTestId("upload-notification")).toBeNull();
    });

    it("stays while a file is still uploading", async () => {
      jest.useFakeTimers();
      mockUpload.mockImplementation(() => ({
        unwrap: () => new Promise(() => {}),
      }));
      renderTab();
      await act(async () => chooseFiles([md("slow.md")]));

      act(() => jest.advanceTimersByTime(60000));
      expect(screen.getByTestId("upload-notification")).toBeTruthy();
      expect(screen.getByText("Uploading…")).toBeTruthy();
    });

    it("restarts the countdown when a new upload begins", async () => {
      jest.useFakeTimers();
      renderTab();
      await act(async () => chooseFiles([md("one.md")]));
      act(() => jest.advanceTimersByTime(15000));

      await act(async () => chooseFiles([md("two.md")]));
      act(() => jest.advanceTimersByTime(15000));
      expect(screen.getByTestId("upload-notification")).toBeTruthy();

      act(() => jest.advanceTimersByTime(5000));
      expect(screen.queryByTestId("upload-notification")).toBeNull();
    });

    it("has a title and a close button at the top right instead of a Dismiss button", async () => {
      renderTab();
      await act(async () => chooseFiles([md("fresh.md")]));
      const notice = await screen.findByTestId("upload-notification");
      expect(
        within(notice).getByRole("heading", { name: "Uploads" })
      ).toBeTruthy();
      expect(screen.queryByText("Dismiss")).toBeNull();
      // The title row comes first, with the close button after the title.
      const title = within(notice).getByText("Uploads");
      const close = within(notice).getByLabelText("Close uploads notification");
      expect(
        title.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        notice.firstChild.contains(title) && notice.firstChild.contains(close)
      ).toBe(true);
    });

    it("closes from the X button, also while a file is still uploading", async () => {
      mockUpload.mockImplementation(() => ({
        unwrap: () => new Promise(() => {}),
      }));
      renderTab();
      await act(async () => chooseFiles([md("slow.md")]));
      fireEvent.click(
        await screen.findByLabelText("Close uploads notification")
      );
      expect(screen.queryByTestId("upload-notification")).toBeNull();
    });

    it("closes from the X button once uploads have finished", async () => {
      renderTab();
      await act(async () => chooseFiles([md("fresh.md")]));
      fireEvent.click(
        await screen.findByLabelText("Close uploads notification")
      );
      expect(screen.queryByTestId("upload-notification")).toBeNull();
    });
  });

  it("uploads files dropped onto the panel", async () => {
    const { container } = renderTab();
    const target = container.firstChild.firstChild;
    await act(async () => {
      fireEvent.dragOver(target, { dataTransfer: { files: [] } });
      fireEvent.drop(target, {
        dataTransfer: { files: [md("dropped.md"), md("two.md")] },
      });
    });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
    expect(mockUpload.mock.calls.map(([a]) => a.file.name).sort()).toEqual([
      "dropped.md",
      "two.md",
    ]);
  });

  it("ignores drops for users without ManageDocument", async () => {
    mockCanManage = false;
    const { container } = renderTab();
    const target = container.firstChild.firstChild;
    await act(async () => {
      fireEvent.drop(target, { dataTransfer: { files: [md("dropped.md")] } });
    });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("keeps successes on partial failure and retries only the failed file", async () => {
    mockUpload.mockImplementation(({ file }) =>
      file.name === "bad.md"
        ? { unwrap: () => Promise.reject({ status: 413 }) }
        : unwrapOk({})
    );
    renderTab();
    await act(async () => chooseFiles([md("good.md"), md("bad.md")]));
    await waitFor(() =>
      expect(screen.getByText("The file is too large")).toBeTruthy()
    );
    expect(screen.getByText("Uploaded")).toBeTruthy();

    mockUpload.mockClear().mockImplementation(() => unwrapOk({}));
    await act(async () => fireEvent.click(screen.getByText("Retry")));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(mockUpload.mock.calls[0][0].file.name).toBe("bad.md");
  });

  it("rejects invalid files locally without calling the server", async () => {
    renderTab();
    await act(async () => chooseFiles([md("notes.txt"), md("big.md", 5000)]));
    expect(screen.getByText(/Only Markdown files/)).toBeTruthy();
    expect(screen.getByText(/larger than/)).toBeTruthy();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("sends a title change without the overwrite warning", async () => {
    renderTab();
    openMenu();
    fireEvent.click(within(screen.getByRole("menu")).getByText("Edit"));
    expect(screen.queryByText(/no version history/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        modelId: "model-1",
        attachmentId: "a1",
        title: "Renamed",
        file: undefined,
      })
    );
  });

  it("warns about overwriting only once a replacement file is chosen", async () => {
    renderTab();
    openMenu();
    fireEvent.click(within(screen.getByRole("menu")).getByText("Edit"));
    expect(screen.queryByText(/no version history/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Replacement Markdown file"), {
      target: { files: [md("v2.md")] },
    });
    expect(await screen.findByText(/no version history/)).toBeTruthy();
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate.mock.calls[0][0].file.name).toBe("v2.md");
  });
});
