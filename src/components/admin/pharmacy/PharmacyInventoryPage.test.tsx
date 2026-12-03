import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PharmacyInventoryPage from "./PharmacyInventoryPage";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const access = vi.fn();
const can = vi.fn();
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access() }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doc-1" }, isStaff: false, can: (k: string) => can(k) }),
}));

const api = vi.hoisted(() => ({
  fetchInventoryItems: vi.fn(),
  fetchBatches: vi.fn(),
  fetchMovements: vi.fn(),
  fetchReorderAlerts: vi.fn(),
  adjustStock: vi.fn(),
}));
vi.mock("@/lib/pharmacy/inventory", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/inventory")>()),
  ...api,
}));

const batches = [
  { id: "b1", item_id: "i1", batch_number: "EXP1", expiry_date: "2020-01-01", mrp: 10, stock_qty: 7, shelf_location: "A1" },
  { id: "b2", item_id: "i1", batch_number: "GOOD1", expiry_date: "2099-01-01", mrp: 12, stock_qty: 20, shelf_location: null },
];

describe("PharmacyInventoryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.mockReturnValue({ visible: true, loading: false });
    can.mockReturnValue(true);
    api.fetchInventoryItems.mockResolvedValue([{ id: "i1", name: "Paracetamol", reorder_level: 5 }]);
    api.fetchBatches.mockResolvedValue(batches);
    api.fetchReorderAlerts.mockResolvedValue([]);
    api.fetchMovements.mockResolvedValue([]);
    api.adjustStock.mockResolvedValue(undefined);
  });

  const openBatches = async () => {
    render(<PharmacyInventoryPage />);
    const tab = await screen.findByRole("tab", { name: "Batches" });
    tab.focus();
    fireEvent.click(tab);
  };

  it("is hidden without access", () => {
    access.mockReturnValue({ visible: false, loading: false });
    render(<PharmacyInventoryPage />);
    expect(screen.queryByRole("heading", { name: "Inventory" })).toBeNull();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });

  it("shows an expired badge on expired batches", async () => {
    await openBatches();
    expect((await screen.findAllByText(/Expired - cannot be sold/i)).length).toBeGreaterThan(0);
  });

  it("hides Adjust stock without pharmacy.manage", async () => {
    can.mockImplementation((k: string) => k !== "pharmacy.manage");
    await openBatches();
    await screen.findAllByText("EXP1");
    expect(screen.queryAllByRole("button", { name: "Adjust stock" })).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: "History" }).length).toBeGreaterThan(0);
  });

  it("submits an adjustment and refreshes", async () => {
    await openBatches();
    await screen.findAllByText("GOOD1");
    fireEvent.click(screen.getAllByRole("button", { name: "Adjust stock" })[0]);
    fireEvent.change(await screen.findByLabelText(/Change/), { target: { value: "-3" } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "damaged in store" } });
    const callsBefore = api.fetchBatches.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));
    await waitFor(() => expect(api.adjustStock).toHaveBeenCalledTimes(1));
    expect(api.adjustStock.mock.calls[0][1]).toBe(-3);
    expect(api.adjustStock.mock.calls[0][2]).toBe("damaged in store");
    await waitFor(() => expect(api.fetchBatches.mock.calls.length).toBe(callsBefore + 1));
  });

  it("blocks an adjustment without a reason", async () => {
    await openBatches();
    await screen.findAllByText("GOOD1");
    fireEvent.click(screen.getAllByRole("button", { name: "Adjust stock" })[0]);
    fireEvent.change(await screen.findByLabelText(/Change/), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save adjustment" }));
    expect(await screen.findByText(/reason/i, { selector: "div" })).toBeInTheDocument();
    expect(api.adjustStock).not.toHaveBeenCalled();
  });
});
