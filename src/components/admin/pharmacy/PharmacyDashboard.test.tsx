import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PharmacyDashboard from "./PharmacyDashboard";

let permissions = new Set<string>();
let access = { visible: true, loading: false };
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doc-1" }, can: (p: string) => permissions.has(p) }),
}));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/lib/pharmacy/inventory", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/inventory")>()),
  fetchReorderAlerts: vi.fn().mockResolvedValue([{ itemId: "i1" }, { itemId: "i2" }]),
  fetchBatches: vi.fn().mockResolvedValue([
    { stock_qty: 5, expiry_date: "2000-01-01" },
    { stock_qty: 5, expiry_date: "2999-01-01" },
  ]),
}));

const renderIt = () => render(<MemoryRouter><PharmacyDashboard /></MemoryRouter>);

describe("PharmacyDashboard", () => {
  beforeEach(() => { access = { visible: true, loading: false }; permissions = new Set(["pharmacy.view"]); });

  it("links to the pharmacy pages the user may open, without recall for view-only users", () => {
    renderIt();
    expect(screen.getByRole("heading", { name: "Pharmacy" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Inventory/ })).toHaveAttribute("href", "/admin/pharmacy/inventory");
    expect(screen.queryByRole("link", { name: /Batch recall/ })).toBeNull();
  });

  it("shows the recall link to users who can manage", () => {
    permissions = new Set(["pharmacy.view", "pharmacy.manage"]);
    renderIt();
    expect(screen.getByRole("link", { name: /Batch recall/ })).toHaveAttribute("href", "/admin/pharmacy/recall");
  });

  it("shows headline numbers", async () => {
    renderIt();
    const box = await screen.findByTestId("pharmacy-headline");
    await waitFor(() => expect(box).toHaveTextContent("2"));
    expect(box).toHaveTextContent("Expired batches with stock");
  });

  it("explains when pharmacy is not available", () => {
    access = { visible: false, loading: false };
    renderIt();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });
});
