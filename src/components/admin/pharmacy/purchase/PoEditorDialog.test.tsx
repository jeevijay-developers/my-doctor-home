import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PoEditorDialog from "./PoEditorDialog";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile }) }));
const proc = vi.hoisted(() => ({ createPurchaseOrder: vi.fn(), replaceDraftPo: vi.fn(), setPoStatus: vi.fn() }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), ...proc }));
const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/rxStock", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/rxStock")>()), searchPharmacyForPrescribing: search }));

const suppliers = [
  { id: "s1", name: "Acme", is_active: true },
  { id: "s2", name: "Old Co", is_active: false },
] as never;
const dolo = { itemId: "i1", name: "Dolo", strength: "650", form: "tablet", sellableQty: 7 };
const future = () => { const d = new Date(Date.now() + 5 * 86400000); return d.toISOString().slice(0, 10); };
const past = () => { const d = new Date(Date.now() - 5 * 86400000); return d.toISOString().slice(0, 10); };

const open = (props = {}) => {
  const onSaved = vi.fn();
  render(<PoEditorDialog open onOpenChange={vi.fn()} suppliers={suppliers} editing={null} onSaved={onSaved} {...props} />);
  return onSaved;
};
const addDolo = async () => {
  fireEvent.change(screen.getByLabelText("Add medicine"), { target: { value: "dol" } });
  fireEvent.click(await screen.findByRole("button", { name: /Dolo 650/ }));
};

beforeEach(() => {
  proc.createPurchaseOrder.mockReset().mockResolvedValue("new-po");
  proc.replaceDraftPo.mockReset().mockResolvedValue(undefined);
  proc.setPoStatus.mockReset().mockResolvedValue(undefined);
  toast.mockReset();
  search.mockReset().mockResolvedValue([dolo]);
});

describe("PoEditorDialog", () => {
  it("creates an order with the typed payload and only lists active suppliers", async () => {
    const onSaved = open();
    expect(screen.queryByRole("option", { name: "Old Co" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/supplier/i), { target: { value: "s1" } });
    const date = future();
    fireEvent.change(screen.getByLabelText(/expected date/i), { target: { value: date } });
    await addDolo();
    expect(await screen.findAllByText(/In stock: 7/)).not.toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/quantity for dolo/i), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText(/unit cost for dolo/i), { target: { value: "2.5" } });
    expect(screen.getAllByText(/25\.00/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /create order/i }));
    await waitFor(() => expect(proc.createPurchaseOrder).toHaveBeenCalledWith("s1", [{ itemId: "i1", qty: 10, unitCost: 2.5 }], date));
    expect(proc.setPoStatus).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith("new-po");
  });

  it("save and mark sent also sends the order", async () => {
    open();
    fireEvent.change(screen.getByLabelText(/supplier/i), { target: { value: "s1" } });
    await addDolo();
    fireEvent.change(screen.getByLabelText(/unit cost for dolo/i), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /save and mark sent/i }));
    await waitFor(() => expect(proc.setPoStatus).toHaveBeenCalledWith("new-po", "sent"));
    expect(proc.createPurchaseOrder).toHaveBeenCalledWith("s1", [{ itemId: "i1", qty: 1, unitCost: 3 }], null);
  });

  it("refuses a past expected date", async () => {
    open();
    fireEvent.change(screen.getByLabelText(/supplier/i), { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText(/expected date/i), { target: { value: past() } });
    await addDolo();
    fireEvent.change(screen.getByLabelText(/unit cost for dolo/i), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /create order/i }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/cannot be in the past/i) }));
    expect(proc.createPurchaseOrder).not.toHaveBeenCalled();
  });

  it("merges a medicine added twice into one line", async () => {
    open();
    await addDolo();
    await addDolo();
    expect(screen.getAllByLabelText(/quantity for dolo/i)).toHaveLength(1);
    expect((screen.getByLabelText(/quantity for dolo/i) as HTMLInputElement).value).toBe("2");
  });

  it("needs a supplier, a line and a cost", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /create order/i }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/choose a supplier/i) }));
    expect(proc.createPurchaseOrder).not.toHaveBeenCalled();
  });

  it("editing a draft locks the supplier and calls replaceDraftPo", async () => {
    const editing = {
      id: "po9", po_number: "PO-9", status: "draft", order_date: "2026-12-01", expected_date: null, closed_reason: null, supplier_id: "s1",
      supplier: { name: "Acme", phone: null, email: null, gstin: null, address: null, contact_person: null },
      lines: [{ line_id: "l1", item_id: "i1", name: "Dolo", strength: "650", form: "tablet", ordered_qty: 4, received_qty: 0, remaining_qty: 4, unit_cost: 2, line_value: 8 }],
      receipts: [],
    } as never;
    const onSaved = open({ editing });
    expect(screen.getByLabelText(/supplier/i)).toBeDisabled();
    expect(screen.queryByRole("button", { name: /mark sent/i })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/quantity for dolo/i), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(proc.replaceDraftPo).toHaveBeenCalledWith("po9", [{ itemId: "i1", qty: 6, unitCost: 2 }], null));
    expect(proc.createPurchaseOrder).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith("po9");
  });
});
