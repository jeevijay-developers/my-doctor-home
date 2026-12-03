import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import PharmacyPurchaseOrdersPage, { buildPrefillLines } from "./PharmacyPurchaseOrdersPage";

const access = { visible: true, loading: false };
const perms = { write: true };
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: stableProfile, isStaff: !perms.write, can: () => perms.write }),
}));

const data = vi.hoisted(() => ({
  pos: [{ id: "po1", supplier_id: "s1", po_number: "PO-1", status: "sent", order_date: "2026-12-01", expected_date: null }],
  suppliers: [{ id: "s1", name: "Acme", contact_person: null, phone: null, email: null, gstin: null, address: null, is_active: true }],
  items: [
    { id: "i1", name: "Dolo", strength: "650", form: "tablet" },
    { id: "i2", name: "Crocin", strength: null, form: "tablet" },
  ],
  poLines: [
    { id: "pl1", po_id: "po1", item_id: "i1", ordered_qty: 10, unit_cost: 2, received_qty: 0 },
    { id: "pl2", po_id: "po1", item_id: "i2", ordered_qty: 5, unit_cost: 3, received_qty: 0 },
  ],
}));
vi.mock("@/integrations/supabase/client", () => {
  const rows: Record<string, unknown[]> = {
    pharmacy_purchase_orders: data.pos, pharmacy_suppliers: data.suppliers, pharmacy_items: data.items, pharmacy_po_lines: data.poLines,
  };
  const chain = (t: string) => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.order = () => q;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows[t], error: null }).then(res);
    return q;
  };
  return { supabase: { from: (t: string) => chain(t), rpc: vi.fn() } };
});
const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/barcodeLookup", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/barcodeLookup")>()), lookupItemByBarcode: lookup }));

const Where = () => {
  const l = useLocation();
  return <div data-testid="state">{JSON.stringify(l.state)}</div>;
};
const renderPage = (state?: unknown) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: "/admin/pharmacy/purchase-orders", state }]}>
      <Routes>
        <Route path="/admin/pharmacy/purchase-orders" element={<><PharmacyPurchaseOrdersPage /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
const scan = (id: string, code: string) => {
  const input = document.getElementById(id) as HTMLInputElement;
  fireEvent.change(input, { target: { value: code } });
  fireEvent.submit(input.closest("form")!);
};
const info = (o = {}) => ({ item_id: "i1", name: "Dolo", strength: "650", form: "tablet", pack_size: 15, is_active: true, sellable_qty: 5, nearest_expiry: null, mrp: 30, ...o });

beforeEach(() => {
  lookup.mockReset();
  perms.write = true;
});

describe("buildPrefillLines", () => {
  it("drops unknown items and duplicates, caps at 200", () => {
    const items = Array.from({ length: 250 }, (_, i) => ({ id: `x${i}`, name: `N${i}`, strength: null, form: "tablet" }));
    const r = buildPrefillLines({ source: "reorder", lines: [{ itemId: "x1", qty: 5 }, { itemId: "nope", qty: 1 }, { itemId: "x1", qty: 9 }] }, items);
    expect(r.lines).toEqual([{ item_id: "x1", ordered_qty: "5", unit_cost: "" }]);
    expect(r.skipped).toBe(2);
    const big = buildPrefillLines({ source: "reorder", lines: items.map((i) => ({ itemId: i.id, qty: 1 })) }, items);
    expect(big.lines).toHaveLength(200);
    expect(big.truncated).toBe(true);
  });
});

describe("PharmacyPurchaseOrdersPage prefill", () => {
  it("opens the new-PO dialog with the Reorder lines, notes skipped items and clears router state", async () => {
    renderPage({ prefill: { source: "reorder", lines: [{ itemId: "i1", qty: 12 }, { itemId: "i2", qty: 4 }, { itemId: "gone", qty: 3 }] } });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/new purchase order/i)).toBeInTheDocument();
    expect(within(dialog).getByRole("note")).toHaveTextContent(/2 items added from reorder suggestions.*1 item was left out/i);
    const qtys = within(dialog).getAllByRole("textbox").filter((e) => (e as HTMLInputElement).value === "12" || (e as HTMLInputElement).value === "4");
    expect(qtys).toHaveLength(2);
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("null"));
  });

  it("does not open for users who cannot create POs, but still clears the state", async () => {
    perms.write = false;
    renderPage({ prefill: { source: "reorder", lines: [{ itemId: "i1", qty: 1 }] } });
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("null"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does nothing without a prefill", async () => {
    renderPage();
    await screen.findAllByText("PO-1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("scanning while building a PO", () => {
  it("adds a scanned item and increments it on repeat", async () => {
    lookup.mockResolvedValue({ item: info(), gs1: null });
    renderPage();
    await screen.findAllByText("PO-1");
    fireEvent.click(screen.getByRole("button", { name: /new purchase order/i }));
    const dialog = await screen.findByRole("dialog");
    scan("po-scan", "8901234567890");
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent(/added dolo 650/i));
    expect(within(dialog).getAllByRole("textbox").some((e) => (e as HTMLInputElement).value === "1")).toBe(true);
    scan("po-scan", "8901234567890");
    await waitFor(() => expect(within(dialog).getAllByRole("textbox").some((e) => (e as HTMLInputElement).value === "2")).toBe(true));
  });
});

describe("scanning while receiving", () => {
  const openGrn = async () => {
    renderPage();
    await screen.findAllByText("PO-1");
    fireEvent.click(screen.getAllByRole("button", { name: /^receive$/i })[0]);
    return screen.findByRole("dialog");
  };

  it("selects the PO line and fills batch + expiry from GS1 without overwriting typed values", async () => {
    lookup.mockResolvedValue({ item: info(), gs1: { gtin: "08901234567890", batch: "LOT9", expiry: "2027-06-30" } });
    const dialog = await openGrn();
    await waitFor(() => expect(within(dialog).getAllByText(/batch no/i)).toHaveLength(2));
    scan("grn-scan", "(01)08901234567890(10)LOT9(17)270630");
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent(/line 1.*Dolo 650.*filled/i));
    expect(within(dialog).getAllByRole("textbox").some((e) => (e as HTMLInputElement).value === "LOT9")).toBe(true);
    expect(dialog.querySelector('input[type="date"][value="2027-06-30"]')).not.toBeNull();

    // user edits the batch; a second scan with another batch must not overwrite it
    const batch = within(dialog).getAllByRole("textbox").find((e) => (e as HTMLInputElement).value === "LOT9") as HTMLInputElement;
    fireEvent.change(batch, { target: { value: "MINE" } });
    lookup.mockResolvedValue({ item: info(), gs1: { gtin: "08901234567890", batch: "OTHER", expiry: "2028-01-31" } });
    scan("grn-scan", "(01)08901234567890(10)OTHER(17)280131");
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent(/line 1/i));
    expect((within(dialog).getAllByRole("textbox").find((e) => (e as HTMLInputElement).value === "MINE") as HTMLInputElement).value).toBe("MINE");
    expect(dialog.querySelector('input[type="date"][value="2027-06-30"]')).not.toBeNull();
  });

  it("says when the item is not on the PO or the barcode is unknown", async () => {
    const dialog = await openGrn();
    lookup.mockResolvedValueOnce({ item: info({ item_id: "i9", name: "Other" }), gs1: null });
    scan("grn-scan", "111111");
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Not on this purchase order"));
    lookup.mockResolvedValueOnce(null);
    scan("grn-scan", "222222");
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent(/not in your catalog/i));
  });
});
