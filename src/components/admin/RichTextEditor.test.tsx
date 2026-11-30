import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import RichTextEditor from "./RichTextEditor";

describe("RichTextEditor word and character count", () => {
  it("follows content that is set from outside (an AI draft), not only typing", async () => {
    const { rerender } = render(<RichTextEditor value="" onChange={vi.fn()} />);
    expect(await screen.findByText("0 words")).toBeInTheDocument();

    rerender(<RichTextEditor value="<p>Gum disease starts with plaque</p>" onChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("5 words")).toBeInTheDocument());
    expect(screen.getByText("30 characters")).toBeInTheDocument();
  });

  it("leaves its own footer out when the page shows the count", async () => {
    render(<RichTextEditor value="<p>Hello there</p>" onChange={vi.fn()} hideStats />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    expect(screen.queryByText(/words$/)).not.toBeInTheDocument();
  });
});
