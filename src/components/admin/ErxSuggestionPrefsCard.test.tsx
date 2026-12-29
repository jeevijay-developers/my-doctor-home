import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ErxSuggestionPrefsCard from "./ErxSuggestionPrefsCard";

const h = vi.hoisted(() => ({ enabled: true, row: null as unknown, rpc: vi.fn() }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: h.enabled, loading: false }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.row, error: null }) }) }) }),
    rpc: h.rpc,
  },
}));

beforeEach(() => { h.enabled = true; h.row = null; h.rpc.mockReset().mockResolvedValue({ error: null }); });

describe("ErxSuggestionPrefsCard", () => {
  it("is on when nothing was saved, and saves off", async () => {
    render(<ErxSuggestionPrefsCard clinicId="c1" />);
    const sw = await screen.findByRole("switch");
    expect(sw).toBeChecked();
    fireEvent.click(sw);
    await waitFor(() => expect(sw).not.toBeChecked());
    expect(h.rpc).toHaveBeenCalledWith("set_erx_clinic_prefs", { _kb_suggestions: false });
  });
  it("keeps the old value when saving fails", async () => {
    h.rpc.mockResolvedValue({ error: { message: "FORBIDDEN" } });
    render(<ErxSuggestionPrefsCard clinicId="c1" />);
    const sw = await screen.findByRole("switch");
    fireEvent.click(sw);
    await waitFor(() => expect(h.rpc).toHaveBeenCalled());
    expect(sw).toBeChecked();
  });
  it("renders nothing with smart prescribing off", () => {
    h.enabled = false;
    expect(render(<ErxSuggestionPrefsCard clinicId="c1" />).container).toBeEmptyDOMElement();
  });
});
