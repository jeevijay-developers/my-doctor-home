import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import PharmacyInventoryPage from "./PharmacyInventoryPage";
import type { BatchRow, InventorySummary, StockRow } from "@/lib/pharmacy/inventoryList";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const access = vi.fn();
let manage = true;
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access() }));
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: stableProfile, isStaff: !manage, can: (k: string) => manage || k === "pharmacy.view" }),
}));

const list = vi.hoisted(() => ({
  fetchStockPage: vi.fn(), fetchBatchPage: vi.fn(), fetchInventorySummary: vi.fn(), fetchExpiredBatchIds: vi.fn(),
  writeOffExpired: vi.fn(), fetchStockForExport: vi.fn(), fetchBatchesForExport: vi.fn(), fetchLowStockForReorder: vi.fn(),
}));
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()), ...list }));
const inv = vi.hoisted(() => ({ adjustStock: vi.fn(), fetchMovements: vi.fn() }));
vi.mock("@/lib/pharmacy/inventory", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/inventory")>()), ...inv }));

const stockRow = (o: Partial<StockRow> = {}): StockRow => ({
  doctor_id: "doc-1", item_id: "i1", name: "Paracetamol 650", strength: null, form: "tablet", is_active: true, reorder_level: 30, reorder_qty: 0,
  max_stock_level: null, barcode: null, suggested_order_qty: 10,
  sellable_qty: 20, expired_qty: 7, batch_count: 2, has_batches: true, nearest_expiry: "2099-01-01", expiring_30_qty: 0, expiring_90_qty: 0,
  value_mrp: 240, value_cost: 150, expired_value_cost: 14, is_low_stock: true, is_out_of_stock: false, ...o,
});
const batchRow = (o: Partial<BatchRow> = {}): BatchRow => ({
  id: "b1", doctor_id: "doc-1", item_id: "i1", item_name: "Paracetamol 650", strength: null, form: "tablet", item_is_active: true, batch_number: "EXP1",
  expiry_date: "2020-01-01", mrp: 10, stock_qty: 7, shelf_location: "A1", created_at: "", days_to_expiry: -100, expiry_status: "expired", ...o,
});
const summary: InventorySummary = {
  stockedItems: 12, lowStockItems: 3, outOfStockItems: 2, expiring30Batches: 1, expiring30Qty: 5, expiring90Batches: 2,
  expiredBatches: 1, expiredQty: 7, expiredValueCost: 14, valueMrp: 5000, valueCost: 3000,
};

const renderPage = () => render(<MemoryRouter><PharmacyInventoryPage /></MemoryRouter>);
const openTab = async (name: RegExp | string) => {
  const t = await screen.findByRole("tab", { name });
  t.focus();
  fireEvent.click(t);
};

describe("PharmacyInventoryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    manage = true;
    access.mockReturnValue({ visible: true, loading: false });
    list.fetchStockPage.mockResolvedValue({ rows: [stockRow()], total: 1 });
    list.fetchBatchPage.mockResolvedValue({ rows: [batchRow(), batchRow({ id: "b2", batch_number: "GOOD1", expiry_date: "2099-01-01", expiry_status: "ok", days_to_expiry: 900, stock_qty: 20 })], total: 2 });
    list.fetchInventorySummary.mockResolvedValue(summary);
    list.fetchExpiredBatchIds.mockResolvedValue(["b1"]);
    list.writeOffExpired.mockResolvedValue(1);
    inv.adjustStock.mockResolvedValue(undefined);
    inv.fetchMovements.mockResolvedValue([]);
  });

  it("is hidden without access", () => {
    access.mockReturnValue({ visible: false, loading: false });
    renderPage();
    expect(screen.queryByRole("heading", { name: "Inventory" })).toBeNull();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
    expect(list.fetchStockPage).not.toHaveBeenCalled();
  });

  it("shows the summary numbers and the stock list with flags", async () => {
    renderPage();
    expect((await screen.findAllByText(/Paracetamol 650/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Low stock").length).toBeGreaterThan(0);
    expect(await screen.findByRole("button", { name: /Expired on shelf: 1/ })).toBeInTheDocument();
    expect(screen.getByText(/cost ₹14/)).toBeInTheDocument(); // managers see cost
    expect(list.fetchStockPage).toHaveBeenCalledWith("doc-1", expect.objectContaining({ filter: "onhand" }), 0);
  });

  it("hides cost figures from view-only staff", async () => {
    manage = false;
    renderPage();
    await screen.findByRole("button", { name: /Expired on shelf: 1/ });
    expect(screen.queryByText(/cost ₹/)).toBeNull();
    expect(screen.queryByText(/At cost/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Write off expired stock" })).toBeNull();
  });

  it("jumps to the reorder tab from the Low stock card and suggests an order quantity", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Low stock: 3/ }));
    await waitFor(() => expect(list.fetchStockPage).toHaveBeenCalledWith("doc-1", expect.objectContaining({ filter: "low", sort: "stock_asc" }), 0));
    expect((await screen.findAllByText("10")).length).toBeGreaterThan(0); // shortfall 30-20 = 10 -> suggested 10
    expect(screen.getByRole("button", { name: "Create purchase order" })).toBeInTheDocument();
  });

  it("sends the ticked low-stock items to the purchase order page", async () => {
    list.fetchLowStockForReorder.mockResolvedValue([
      stockRow({ item_id: "i1", suggested_order_qty: 10 }),
      stockRow({ item_id: "i2", name: "Amoxicillin", suggested_order_qty: 24 }),
    ]);
    list.fetchStockPage.mockResolvedValue({ rows: [stockRow({ item_id: "i1" }), stockRow({ item_id: "i2", name: "Amoxicillin", suggested_order_qty: 24 })], total: 2 });
    let seen: unknown = null;
    const Probe = () => { seen = useLocation().state; return <div>PO page</div>; };
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<PharmacyInventoryPage />} />
          <Route path="/admin/pharmacy/purchase-orders" element={<Probe />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Low stock: 3/ }));
    fireEvent.click((await screen.findAllByLabelText("Include Amoxicillin in purchase order"))[0]); // untick
    fireEvent.click(await screen.findByRole("button", { name: /Create purchase order \(1\)/ }));
    expect(await screen.findByText("PO page")).toBeInTheDocument();
    expect(seen).toEqual({ prefill: { source: "reorder", lines: [{ itemId: "i1", qty: 10 }] } });
  });

  it("opens one item's batches from the Stock tab", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByRole("button", { name: /View batches of Paracetamol 650/ }))[0]);
    await waitFor(() => expect(list.fetchBatchPage).toHaveBeenCalledWith("doc-1", expect.objectContaining({ itemId: "i1", showEmpty: true }), 0));
    expect(await screen.findByText("Item:")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all items" }));
    await waitFor(() => expect(list.fetchBatchPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ itemId: null }), 0));
  });

  it("shows an expired badge and offers a per-batch write off only on expired stock", async () => {
    renderPage();
    await openTab(/Batches/);
    expect((await screen.findAllByText(/Expired - cannot be sold/i)).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Write off Paracetamol 650 batch EXP1/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Write off Paracetamol 650 batch GOOD1/ })).toBeNull();
  });

  it("writes off all expired stock after a confirmation", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Write off expired stock" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/1 expired batch will be removed/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Write off" }));
    await waitFor(() => expect(list.writeOffExpired).toHaveBeenCalledWith(["b1"]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("keeps the confirmation open and shows the reason when a write off is refused", async () => {
    list.writeOffExpired.mockRejectedValue(new Error("NOT_EXPIRED"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Write off expired stock" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Write off" }));
    expect(await screen.findByText("Only expired batches can be written off.")).toBeInTheDocument();
  });

  it("adjusts by counting the shelf and records a preset reason", async () => {
    renderPage();
    await openTab(/Batches/);
    fireEvent.click((await screen.findAllByRole("button", { name: "Adjust stock" }))[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "I counted the shelf" }));
    fireEvent.change(within(dialog).getByLabelText("Counted quantity"), { target: { value: "4" } });
    expect(within(dialog).getByText(/Removes 3/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save adjustment" }));
    await waitFor(() => expect(inv.adjustStock).toHaveBeenCalledWith("b1", -3, "Stock count correction"));
  });

  it("refuses an Other reason without a note and a count equal to the system", async () => {
    renderPage();
    await openTab(/Batches/);
    fireEvent.click((await screen.findAllByRole("button", { name: "Adjust stock" }))[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Change (use - to remove)"), { target: { value: "-2" } });
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Other" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save adjustment" }));
    expect(await within(dialog).findByText(/at least 3 characters/)).toBeInTheDocument();
    expect(inv.adjustStock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "I counted the shelf" }));
    fireEvent.change(within(dialog).getByLabelText("Counted quantity"), { target: { value: "7" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save adjustment" }));
    expect(await within(dialog).findByText(/nothing to adjust/)).toBeInTheDocument();
  });

  it("shows batch history with the balance after each movement", async () => {
    inv.fetchMovements.mockResolvedValue([
      { id: "m2", movement_type: "sale", qty_delta: -3, reason: null, created_at: "2026-12-02T10:00:00Z" },
      { id: "m1", movement_type: "grn_receipt", qty_delta: 10, reason: null, created_at: "2026-12-01T10:00:00Z" },
    ]);
    renderPage();
    await openTab(/Batches/);
    fireEvent.click((await screen.findAllByRole("button", { name: "History" }))[0]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Sold")).toBeInTheDocument();
    expect(within(dialog).getByText("Received from supplier")).toBeInTheDocument();
    expect(within(dialog).getByText("Balance after: 7")).toBeInTheDocument(); // today's stock
    expect(within(dialog).getByText("Balance after: 10")).toBeInTheDocument(); // 7 + 3 sold
  });

  it("view-only staff can see history but not adjust", async () => {
    manage = false;
    renderPage();
    await openTab(/Batches/);
    expect((await screen.findAllByRole("button", { name: "History" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Adjust stock" })).toBeNull();
  });

  it("shows an error with a retry when the stock list fails to load", async () => {
    list.fetchStockPage.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByText(/Could not load stock: boom/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getAllByText(/Paracetamol 650/).length).toBeGreaterThan(0));
  });

  it("refresh reloads the list and the summary", async () => {
    renderPage();
    await screen.findAllByText(/Paracetamol 650/);
    const before = list.fetchInventorySummary.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh inventory" }));
    await waitFor(() => expect(list.fetchInventorySummary.mock.calls.length).toBeGreaterThan(before));
  });
});
