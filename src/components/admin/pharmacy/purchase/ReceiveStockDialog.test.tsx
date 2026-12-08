import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReceiveStockDialog from "./ReceiveStockDialog";

const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/useBarcodeScanner", () => ({ useBarcodeScanner: vi.fn() }));
const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/barcodeLookup", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/barcodeLookup")>()), lookupItemByBarcode: lookup }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ order: () => Promise.resolve({ data: [{ id: "i9", name: "Crocin", strength: "500", form: "tablet", shelf_location: "C-1" }], error: null }) }),
        in: () => Promise.resolve({ data: [{ id: "i1", shelf_location: "A-3" }], error: null }),
      }),
    }),
  },
}));
const proc = vi.hoisted(() => ({ receiveStock: vi.fn(), fetchPoDetail: vi.fn(), fetchSuppliersOverview: vi.fn() }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), ...proc }));

const po = { id: "po1", supplier_id: "s1", po_number: "PO-1" };
const detail = {
  lines: [
    { line_id: "l1", item_id: "i1", name: "Dolo", strength: "650", form: "tablet", ordered_qty: 20, received_qty: 5, remaining_qty: 15, unit_cost: 4, line_value: 80 },
    { line_id: "l2", item_id: "i2", name: "Done", strength: null, form: "tablet", ordered_qty: 5, received_qty: 5, remaining_qty: 0, unit_cost: 1, line_value: 5 },
  ],
};
const type = (label: RegExp | string, v: string, i = 0) => fireEvent.change(screen.getAllByLabelText(label)[i], { target: { value: v } });
const futureDate = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

describe("ReceiveStockDialog", () => {
  beforeEach(() => {
    Object.values(proc).forEach((f) => f.mockReset());
    lookup.mockReset();
    proc.fetchPoDetail.mockResolvedValue(detail);
    proc.fetchSuppliersOverview.mockResolvedValue([{ id: "s1", name: "MedCo" }]);
    proc.receiveStock.mockResolvedValue("grn1");
  });

  const open = async () => {
    const onDone = vi.fn();
    render(<ReceiveStockDialog po={po} onClose={vi.fn()} onDone={onDone} />);
    await screen.findByText(/Dolo 650/);
    return onDone;
  };

  it("prefills from remaining quantities and skips fully received lines", async () => {
    await open();
    expect(screen.getByText("15 still due")).toBeInTheDocument();
    expect((screen.getByLabelText(/^Quantity/) as HTMLInputElement).value).toBe("15");
    expect(screen.queryByText(/Done/)).not.toBeInTheDocument();
    expect(screen.getByTestId("rcv-totals")).toHaveTextContent("1 line, 15 units");
  });

  it("sends invoice fields and the line to receiveStock, then calls onDone", async () => {
    const onDone = await open();
    type(/Supplier invoice no/, "INV-7");
    type(/Batch no/, "B1");
    type(/^Expiry/, futureDate(400));
    type(/^MRP/, "9");
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(proc.receiveStock).toHaveBeenCalledWith("po1", "s1",
      [expect.objectContaining({ poLineId: "l1", itemId: "i1", qty: 15, unitCost: 4, mrp: 9, batchNumber: "B1" })], "INV-7", null);
  });

  it("shows the DUPLICATE_INVOICE message and does not finish", async () => {
    const onDone = await open();
    proc.receiveStock.mockRejectedValue(new Error("DUPLICATE_INVOICE"));
    type(/Batch no/, "B1"); type(/^Expiry/, futureDate(400)); type(/^MRP/, "9");
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    expect(await screen.findByText(/already received/)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("blocks past expiry and MRP below cost with worded errors", async () => {
    await open();
    type(/Batch no/, "B1"); type(/^Expiry/, "2020-01-01"); type(/^MRP/, "2");
    expect(screen.getByText(/Expiry date has already passed/)).toBeInTheDocument();
    expect(screen.getByText(/MRP is below the cost price/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    expect(await screen.findByText(/Fix the lines/)).toBeInTheDocument();
    expect(proc.receiveStock).not.toHaveBeenCalled();
  });

  it("does not show 'Enter ...' errors on a freshly opened line, only after leaving it or pressing Receive", async () => {
    await open();
    expect(screen.queryByText(/Error: Enter a batch number/)).not.toBeInTheDocument();
    expect(screen.getByText(/Fill in the batch number, expiry date and MRP/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    expect(await screen.findByText(/Error: Enter a batch number/)).toBeInTheDocument();
    expect(screen.getByText(/Error: Enter an expiry date/)).toBeInTheDocument();
    expect(screen.getByText(/Error: Enter the MRP/)).toBeInTheDocument();
    expect(proc.receiveStock).not.toHaveBeenCalled();
  });

  it("shows the empty-field errors once focus leaves the line", async () => {
    await open();
    const batch = screen.getByLabelText(/Batch no/);
    batch.focus();
    fireEvent.blur(batch, { relatedTarget: document.body });
    expect(await screen.findByText(/Error: Enter a batch number/)).toBeInTheDocument();
  });

  it("warns on short-dated stock and notes over-receipt", async () => {
    await open();
    type(/^Expiry/, futureDate(80));
    expect(screen.getByText(/Warning: Short-dated/)).toBeInTheDocument();
    type(/^Quantity/, "20");
    expect(screen.getByText(/Over-receipt is allowed/)).toBeInTheDocument();
  });

  it("can remove a line and receive all remaining restores the quantity", async () => {
    await open();
    type(/^Quantity/, "3");
    fireEvent.click(screen.getByRole("button", { name: "Receive all remaining" }));
    expect((screen.getByLabelText(/^Quantity/) as HTMLInputElement).value).toBe("15");
    fireEvent.click(screen.getByRole("button", { name: "Remove line 1" }));
    expect(screen.queryByLabelText(/^Quantity/)).not.toBeInTheDocument();
  });

  it("without a PO requires a supplier", async () => {
    render(<ReceiveStockDialog po={null} onClose={vi.fn()} onDone={vi.fn()} />);
    await screen.findByRole("option", { name: "MedCo" });
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    expect(await screen.findByText("Choose a supplier.")).toBeInTheDocument();
    expect(proc.receiveStock).not.toHaveBeenCalled();
  });

  it("scanning a pack selects its line and fills batch and expiry", async () => {
    await open();
    lookup.mockResolvedValue({ item: { item_id: "i1", name: "Dolo", strength: "650", form: "tablet", is_active: true }, gs1: { batch: "GB9", expiry: "2028-05-31" } });
    const scan = screen.getByLabelText(/Scan a pack/);
    await act(async () => {
      fireEvent.change(scan, { target: { value: "8901234567890" } });
      fireEvent.submit(scan.closest("form")!);
    });
    await waitFor(() => expect((screen.getByLabelText(/^Batch no/) as HTMLInputElement).value).toBe("GB9"));
    expect(screen.getByText(/Line 1: Dolo 650/)).toBeInTheDocument();
  });

  it("prefills the shelf from the catalog, sends it, and never overwrites typed text", async () => {
    const onDone = await open();
    await waitFor(() => expect((screen.getByLabelText(/Shelf/) as HTMLInputElement).value).toBe("A-3"));
    type(/Shelf/, "B-9");
    type(/Batch no/, "B1"); type(/^Expiry/, futureDate(400)); type(/^MRP/, "9");
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(proc.receiveStock.mock.calls[0][2][0]).toEqual(expect.objectContaining({ shelfLocation: "B-9" }));
  });

  it("sends a blank shelf as null", async () => {
    const onDone = await open();
    await waitFor(() => expect((screen.getByLabelText(/Shelf/) as HTMLInputElement).value).toBe("A-3"));
    type(/Shelf/, "  ");
    type(/Batch no/, "B1"); type(/^Expiry/, futureDate(400)); type(/^MRP/, "9");
    fireEvent.click(screen.getByRole("button", { name: /Receive stock \(/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(proc.receiveStock.mock.calls[0][2][0].shelfLocation).toBeNull();
  });

  it("prefills the shelf when a medicine is picked in no-PO mode", async () => {
    render(<ReceiveStockDialog po={null} onClose={vi.fn()} onDone={vi.fn()} />);
    await screen.findByRole("option", { name: /Crocin/ });
    fireEvent.change(screen.getByLabelText("Medicine for line 1"), { target: { value: "i9" } });
    expect((screen.getByLabelText(/Shelf/) as HTMLInputElement).value).toBe("C-1");
  });
});
