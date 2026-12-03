import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const fetchMode = vi.fn();
vi.mock("@/lib/pharmacyCompliance", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacyCompliance")>()),
  fetchDispensingMode: (...a: unknown[]) => fetchMode(...a),
}));

import { DispensingModePrompt } from "./DispensingModeCard";

const show = (props: { isOwner?: boolean } = {}) =>
  render(<MemoryRouter><DispensingModePrompt doctorId="c1" {...props} /></MemoryRouter>);

beforeEach(() => {
  fetchMode.mockReset();
  sessionStorage.clear();
});

describe("DispensingModePrompt", () => {
  it("shows while unconfirmed, links the owner to Compliance and can be dismissed", async () => {
    fetchMode.mockResolvedValue({ mode: null, confirmed: false });
    show();
    expect(await screen.findByText(/choose how this pharmacy dispenses/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /choose dispensing mode/i })).toHaveAttribute("href", "/admin/pharmacy/compliance");
    fireEvent.click(screen.getByRole("button", { name: /remind me later/i }));
    expect(screen.queryByText(/choose how this pharmacy dispenses/i)).toBeNull();
  });

  it("is absent once the mode is confirmed", async () => {
    fetchMode.mockResolvedValue({ mode: "licensed_pharmacy", confirmed: true });
    const { container } = show();
    await waitFor(() => expect(fetchMode).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("tells staff to ask the owner instead of offering a link", async () => {
    fetchMode.mockResolvedValue({ mode: null, confirmed: false });
    show({ isOwner: false });
    expect(await screen.findByText(/ask the clinic owner/i)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
