import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import PharmacyCompliancePage from "./PharmacyCompliancePage";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const access = vi.fn();
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access() }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1" }, isStaff: false, can: () => true }) }));
vi.mock("@/lib/pharmacyCompliance", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacyCompliance")>()),
  fetchLicenseAlerts: vi.fn().mockResolvedValue([]),
  fetchLicenseDetails: vi.fn().mockResolvedValue(null),
  fetchH1Register: vi.fn().mockResolvedValue([]),
  fetchNdpsRegister: vi.fn().mockResolvedValue([]),
}));

describe("PharmacyCompliancePage", () => {
  beforeEach(() => access.mockReset());

  it("renders nothing sensitive when the pharmacy module is not visible", () => {
    access.mockReturnValue({ visible: false, loading: false });
    render(<MemoryRouter><PharmacyCompliancePage /></MemoryRouter>);
    expect(screen.queryByRole("heading", { name: "Compliance" })).toBeNull();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });

  it("renders the page when visible", () => {
    access.mockReturnValue({ visible: true, loading: false });
    render(<MemoryRouter><PharmacyCompliancePage /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Compliance" })).toBeInTheDocument();
  });
});
