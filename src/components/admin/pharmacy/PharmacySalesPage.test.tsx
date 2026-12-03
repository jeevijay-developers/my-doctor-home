import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PharmacySalesPage from "./PharmacySalesPage";

const access = { visible: true, loading: false };
const perms = { dispense: true };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ can: () => perms.dispense }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

describe("PharmacySalesPage", () => {
  it("shows the new-sale form when pharmacy is visible and the caller may dispense", () => {
    access.visible = true;
    perms.dispense = true;
    render(<PharmacySalesPage />);
    expect(screen.getByLabelText(/add medicine/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /record sale/i })).toBeDisabled();
  });

  it("does not render the sales UI when the pharmacy feature/permission gate is closed", () => {
    access.visible = false;
    render(<PharmacySalesPage />);
    expect(screen.queryByLabelText(/add medicine/i)).not.toBeInTheDocument();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });

  it("hides the sell form from staff without pharmacy.dispense", () => {
    access.visible = true;
    perms.dispense = false;
    render(<PharmacySalesPage />);
    expect(screen.queryByLabelText(/add medicine/i)).not.toBeInTheDocument();
    expect(screen.getByText(/do not have permission to sell/i)).toBeInTheDocument();
  });
});
