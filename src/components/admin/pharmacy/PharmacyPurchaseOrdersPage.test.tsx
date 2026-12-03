import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import PharmacyPurchaseOrdersPage, { buildPrefillLines } from "./PharmacyPurchaseOrdersPage";

const access = { visible: true, loading: false };
const perms = { write: true };
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => ({ licenceNo: null, pharmacistReg: null, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: stableProfile, isStaff: !perms.write, can: () => perms.write }),
}));

const data = vi.hoisted(() => ({
  items: [
    { id: "i1", name: "Dolo", strength: "650", form: "tablet" },
    { id: "i2", name: "Crocin", strength: null, form: "tablet" },
  ],
}));
vi.mock("@/integrations/supabase/client", () => {
  const chain = () => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.order = () => q;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: data.items, error: null }).then(res);
    return q;
  };
  return { supabase: { from: () => chain(), rpc: vi.fn() } };
});

const proc = vi.hoisted(() => ({
  fetchSuppliersOverview: vi.fn(),
  fetchPoPage: vi.fn(),
  fetchPoDetail: vi.fn(),
}));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), ...proc }));
const receiveProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock("./purchase/ReceiveStockDialog", () => ({
  default: (p: { po: unknown; onClose: () => void; onDone: () => void }) => {
    receiveProps.last = p.po;
    return <div data-testid="receive-dialog">{JSON.stringify(p.po)}<button onClick={p.onDone}>done</button></div>;
  },
}));
vi.mock("./purchase/ReceiptsTab", () => ({ default: (p: { active: boolean; refreshKey: number }) => <div data-testid="receipts">{String(p.active)}-{p.refreshKey}</div> }));

const poRow = { id: "po1", po_number: "PO-1", status: "sent", order_date: "2026-12-01", expected_date: null, supplier_id: "s1", supplier_name: "Acme", is_overdue: false, line_count: 2, ordered_value: 40, ordered_qty: 15, received_qty: 0 };
const detail = {
  id: "po1", po_number: "PO-1", status: "sent", order_date: "2026-12-01", expected_date: null, closed_reason: null, supplier_id: "s1",
  supplier: { name: "Acme", phone: null, email: null, gstin: null, address: null, contact_person: null },
  lines: [], receipts: [],
};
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
  proc.fetchSuppliersOverview.mockReset().mockResolvedValue([{ id: "s1", name: "Acme", is_active: true }]);
  proc.fetchPoPage.mockReset().mockResolvedValue({ total: 1, counts: { all: 1, open: 1, draft: 0, sent: 1, partially_received: 0, received: 0, cancelled: 0, overdue: 0 }, open_value: 40, rows: [poRow] });
  proc.fetchPoDetail.mockReset().mockResolvedValue(detail);
  receiveProps.last = null;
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

describe("receiving", () => {
  it("opens the receive dialog without a PO from the header button", async () => {
    renderPage();
    await screen.findAllByText("PO-1");
    fireEvent.click(screen.getByRole("button", { name: /receive without po/i }));
    expect(await screen.findByTestId("receive-dialog")).toHaveTextContent("null");
  });

  it("opens the receive dialog for the PO from its detail and refreshes the receipts key when done", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByText("PO-1"))[0]);
    fireEvent.click(await screen.findByRole("button", { name: /^receive$/i }));
    const dlg = await screen.findByTestId("receive-dialog");
    expect(dlg).toHaveTextContent('"po_number":"PO-1"');
    fireEvent.click(within(dlg).getByText("done"));
    await waitFor(() => expect(screen.queryByTestId("receive-dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(proc.fetchPoPage.mock.calls.length).toBeGreaterThan(1));
  });

  it("hides write buttons without the purchase permission", async () => {
    perms.write = false;
    renderPage();
    await screen.findAllByText("PO-1");
    expect(screen.queryByRole("button", { name: /new purchase order/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /receive without po/i })).not.toBeInTheDocument();
  });
});
