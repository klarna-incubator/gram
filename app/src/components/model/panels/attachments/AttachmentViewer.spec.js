import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { MockTheme } from "../../../../MockTheme";
import { AttachmentViewer, editingHint } from "./AttachmentViewer";

const mockFetch = jest.fn();
jest.mock("../../../../api/gram/attachments", () => ({
  fetchAttachmentText: (args) => mockFetch(args),
}));

const attachment = (over = {}) => ({
  attachmentId: "a1",
  title: "notes.md",
  filename: "notes.md",
  ...over,
});

const renderViewer = (props = {}) =>
  render(
    <MockTheme>
      <AttachmentViewer
        attachment={attachment()}
        modelId="model-1"
        canManage={true}
        onClose={jest.fn()}
        {...props}
      />
    </MockTheme>
  );

beforeEach(() =>
  mockFetch.mockReset().mockResolvedValue("# Hello\n\nbody text")
);
afterEach(cleanup);

describe("AttachmentViewer", () => {
  it("loads the document and renders it as sanitized markdown", async () => {
    renderViewer();
    expect(mockFetch).toHaveBeenCalledWith({
      modelId: "model-1",
      attachmentId: "a1",
    });
    const content = await screen.findByTestId("markdown-content");
    expect(content.querySelector("h1").textContent).toBe("Hello");
    expect(content.textContent).toContain("body text");
  });

  it("never renders scripts or images from the document", async () => {
    mockFetch.mockResolvedValue(
      "# t\n\n<script>window.pwned=1</script>\n\n![x](https://evil.example/a.png)\n\n[bad](javascript:alert(1))"
    );
    renderViewer();
    const content = await screen.findByTestId("markdown-content");
    expect(content.querySelector("script, img")).toBeNull();
    expect(content.innerHTML).not.toMatch(/javascript:|evil\.example/);
    expect(window.pwned).toBeUndefined();
  });

  it("is read-only: it offers no editing controls", async () => {
    renderViewer();
    await screen.findByTestId("markdown-content");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Save")).toBeNull();
  });

  it("tells managers to upload a file with the same name to change it", async () => {
    renderViewer();
    await screen.findByTestId("markdown-content");
    expect(screen.getByText(/read-only view/)).toBeTruthy();
    expect(screen.getByText(/upload a file named “notes\.md”/)).toBeTruthy();
    expect(screen.getByText(/no version history/)).toBeTruthy();
  });

  it("points to Edit when the title no longer matches the filename", () => {
    expect(editingHint(attachment({ title: "Threat notes" }), true)).toMatch(
      /use Edit and choose Replace file/
    );
  });

  it("explains that write access is needed for users who cannot manage documents", async () => {
    renderViewer({ canManage: false });
    await screen.findByTestId("markdown-content");
    expect(
      screen.getByText(/requires write access to this model/)
    ).toBeTruthy();
    expect(screen.queryByText(/upload a file named/)).toBeNull();
  });

  it("shows an error when the document cannot be loaded", async () => {
    mockFetch.mockRejectedValue(new Error("Could not load the document (404)"));
    renderViewer();
    expect(
      await screen.findByText("Could not load the document (404)")
    ).toBeTruthy();
    expect(screen.queryByTestId("markdown-content")).toBeNull();
  });

  it("closes from the close button", async () => {
    const onClose = jest.fn();
    renderViewer({ onClose });
    await screen.findByTestId("markdown-content");
    fireEvent.click(screen.getByLabelText("Close viewer"));
    expect(onClose).toHaveBeenCalled();
  });
});
