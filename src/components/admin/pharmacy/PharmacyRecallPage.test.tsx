import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import PharmacyRecallPage from "./PharmacyRecallPage";

const state = { visible: true, can: true };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: state.visible, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ can: () => state.can }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [] }) }) }) }), rpc: vi.fn() },
}));

describe("PharmacyRecallPage", () => {
  beforeEach(() => { state.visible = true; state.can = true; });

  it("renders for a user with pharmacy.manage", () => {
    render(<PharmacyRecallPage />);
    expect(screen.getByPlaceholderText(/search by medicine/i)).toBeInTheDocument();
  });

  it("refuses without pharmacy.manage", () => {
    state.can = false;
    render(<PharmacyRecallPage />);
    expect(screen.queryByPlaceholderText(/search by medicine/i)).not.toBeInTheDocument();
    expect(screen.getByText(/do not have access/i)).toBeInTheDocument();
  });

  it("refuses when the pharmacy feature is not visible", () => {
    state.visible = false;
    render(<PharmacyRecallPage />);
    expect(screen.getByText(/do not have access/i)).toBeInTheDocument();
  });
});
