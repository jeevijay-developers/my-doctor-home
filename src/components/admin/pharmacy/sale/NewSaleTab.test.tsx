import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import NewSaleTab from "./NewSaleTab";
import type { PreviewLine, SalePreview } from "@/lib/pharmacy/sales";

const profile = vi.hoisted(() => ({ id: "doc-1" }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile, can: () => true }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/barcodeLookup", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/barcodeLookup")>()), lookupItemByBarcode: lookup }));
const previewFn = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/sales", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/sales")>()), fetchSalePreview: previewFn }));
const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/rxStock", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/rxStock")>()), searchPharmacyForPrescribing: search }));
const createSale = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/dispensing", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/dispensing")>()), createOtcSale: createSale }));
const dmode = vi.hoisted(() => ({ mode: "pharmacy" as string | null, confirmed: false }));
vi.mock("@/lib/pharmacy/salePatient", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/salePatient")>()),
  useDispensingMode: () => ({ ...dmode, loading: false }),
  searchClinicPatients: vi.fn().mockResolvedValue([]),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const item = (o = {}) => ({
  item_id: "i1", name: "Dolo", strength: "650", form: "tablet", pack_size: 15, is_active: true, sellable_qty: 30, nearest_expiry: "2027-01-01", mrp: 30, ...o,
});
const pline = (o: Partial<PreviewLine> = {}): PreviewLine => ({
  item_id: "i1", name: "Dolo", strength: "650", form: "tablet", schedule_class: null, pack_size: 15, qty: 1, gst_rate: 12,
  amount: 2, gst_amount: 0.21, unit_price: 2, sellable_qty: 30, nearest_expiry: "2027-01-01", batches: [], ok: true, error: null, ...o,
});
const prev = (lines: PreviewLine[], o: Partial<SalePreview> = {}): SalePreview => ({
  lines, total: lines.reduce((a, l) => a + l.amount, 0), gst_total: 0.21, all_ok: lines.every((l) => l.ok), ...o,
});
const rx = (o = {}) => ({
  itemId: "i2", name: "Crocin", strength: "500", form: "tablet", genericName: "Paracetamol", scheduleClass: null,
  sellableQty: 50, nearestExpiry: "2027-06-30", expiring90Qty: 0, mrp: 25, ...o,
});

const onRecorded = vi.fn();
const renderTab = () => render(<MemoryRouter><NewSaleTab active onRecorded={onRecorded} /></MemoryRouter>);
const scan = (code: string) => {
  const input = screen.getByLabelText(/scan barcode/i);
  fireEvent.change(input, { target: { value: code } });
  fireEvent.submit(input.closest("form")!);
};
const addDolo = async () => {
  lookup.mockResolvedValue({ item: item(), gs1: null });
  scan("8901234567890");
  return screen.findByLabelText(/quantity for dolo 650/i);
};
const record = () => screen.getByRole("button", { name: /record sale/i });

describe("NewSaleTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dmode.mode = "pharmacy";
    dmode.confirmed = false;
    previewFn.mockImplementation(async (_d: string, lines: { itemId: string; qty: number }[]) =>
      prev(lines.map((l) => pline({ item_id: l.itemId, qty: l.qty, amount: 2 * l.qty }))));
    createSale.mockResolvedValue("sale-1");
    search.mockResolvedValue([]);
  });

  it("renders the scan field and a disabled record button when empty", () => {
    renderTab();
    expect(screen.getByLabelText(/scan barcode/i)).toHaveAttribute("data-scan-target");
    expect(screen.getByLabelText(/scan barcode/i)).toHaveAttribute("id", "sale-scan");
    expect(record()).toBeDisabled();
    expect(screen.getByText(/nothing added yet/i)).toBeInTheDocument();
  });

  it("shows prices from the preview and the unit wording", async () => {
    renderTab();
    await addDolo();
    expect(await screen.findByText(/per tablet/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("sale-total")).toHaveTextContent("₹2.00"));
    expect(screen.getByText("tablet")).toBeInTheDocument();
    expect(previewFn).toHaveBeenCalledWith("doc-1", [{ itemId: "i1", qty: 1 }]);
  });

  it("changes quantity with the stepper, the number box and the pack button", async () => {
    renderTab();
    const qty = await addDolo();
    fireEvent.click(screen.getByRole("button", { name: /increase quantity of dolo 650/i }));
    expect(qty).toHaveValue(2);
    fireEvent.click(screen.getByRole("button", { name: /decrease quantity of dolo 650/i }));
    expect(qty).toHaveValue(1);
    fireEvent.click(screen.getByRole("button", { name: /\+ pack \(15\)/i }));
    expect(qty).toHaveValue(16);
    fireEvent.change(qty, { target: { value: "5" } });
    expect(qty).toHaveValue(5);
    await waitFor(() => expect(previewFn).toHaveBeenLastCalledWith("doc-1", [{ itemId: "i1", qty: 5 }]));
  });

  it("warns and blocks when the quantity is above the stock", async () => {
    renderTab();
    const qty = await addDolo();
    fireEvent.change(qty, { target: { value: "99" } });
    expect(await screen.findByText(/only 30 in stock/i)).toBeInTheDocument();
    expect(record()).toBeDisabled();
  });

  it("shows an expiry note when the used batch expires within 90 days", async () => {
    const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    previewFn.mockResolvedValue(prev([pline({ batches: [{ batch_number: "B7", expiry_date: soon, qty: 10, mrp: 30 }] })]));
    renderTab();
    await addDolo();
    expect(await screen.findByText(/batch b7 expires/i)).toBeInTheDocument();
    expect(record()).not.toBeDisabled();
  });

  it("blocks recording when the preview says a line is not ok", async () => {
    previewFn.mockResolvedValue(prev([pline({ ok: false, error: "GST_RATE_NOT_SET", amount: 0 })]));
    renderTab();
    await addDolo();
    expect(await screen.findByText(/no gst rate set/i)).toBeInTheDocument();
    expect(record()).toBeDisabled();
  });

  it("search combobox adds a medicine with Enter and keeps focus in the box", async () => {
    search.mockResolvedValue([rx()]);
    renderTab();
    const box = screen.getByRole("combobox", { name: /add medicine/i });
    box.focus();
    fireEvent.change(box, { target: { value: "cro" } });
    const opt = await screen.findByRole("option", { name: /crocin 500/i });
    expect(opt).toHaveTextContent(/paracetamol/i);
    expect(opt).toHaveTextContent(/in stock: 50/i);
    expect(opt).toHaveTextContent(/mrp ₹25\.00 per pack/i);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByLabelText(/quantity for crocin 500/i)).toHaveValue(1);
    expect(box).toHaveFocus();
    expect(box).toHaveValue("");
  });

  it("disables an out-of-stock option and shows a schedule badge", async () => {
    search.mockResolvedValue([rx({ sellableQty: 0 }), rx({ itemId: "i3", name: "Alprax", scheduleClass: "H1" })]);
    renderTab();
    const box = screen.getByRole("combobox", { name: /add medicine/i });
    fireEvent.change(box, { target: { value: "al" } });
    const out = await screen.findByRole("option", { name: /crocin 500/i });
    expect(out).toHaveAttribute("aria-disabled", "true");
    expect(out).toHaveTextContent(/out of stock/i);
    fireEvent.click(out);
    expect(screen.queryByLabelText(/quantity for crocin/i)).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /alprax/i })).toHaveTextContent(/schedule h1/i);
  });

  it("scan: unknown, inactive and out-of-stock messages, increment, stock cap", async () => {
    renderTab();
    lookup.mockResolvedValueOnce(null);
    scan("0000000000");
    expect(await screen.findByText(/barcode not in your catalog/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open the catalog/i })).toHaveAttribute("href", "/admin/pharmacy/catalog");
    lookup.mockResolvedValueOnce({ item: item({ is_active: false }), gs1: null });
    scan("111111");
    expect(await screen.findByText(/inactive and cannot be sold/i)).toBeInTheDocument();
    lookup.mockResolvedValueOnce({ item: item({ sellable_qty: 0 }), gs1: null });
    scan("222222");
    expect(await screen.findByText(/dolo 650 is out of stock/i)).toBeInTheDocument();
    lookup.mockResolvedValue({ item: item({ sellable_qty: 2 }), gs1: null });
    scan("333333");
    expect(await screen.findByLabelText(/quantity for dolo 650/i)).toHaveValue(1);
    scan("333333");
    await waitFor(() => expect(screen.getByLabelText(/quantity for dolo 650/i)).toHaveValue(2));
    scan("333333");
    expect(await screen.findByText(/only 2 of dolo 650 in stock/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/quantity for dolo 650/i)).toHaveValue(2);
  });

  it("payment is a segmented control; UPI shows an optional reference", async () => {
    renderTab();
    const cash = screen.getByRole("button", { name: "Cash" });
    expect(cash).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "UPI" }));
    expect(screen.getByRole("button", { name: "UPI" })).toHaveAttribute("aria-pressed", "true");
    expect(cash).toHaveAttribute("aria-pressed", "false");
    const ref = screen.getByLabelText(/reference/i);
    expect(ref).toHaveAttribute("maxlength", "40");
    expect(ref).toHaveAttribute("placeholder", expect.stringMatching(/12-digit UTR/));
    fireEvent.click(screen.getByRole("button", { name: "Pay later" }));
    expect(screen.queryByLabelText(/reference/i)).not.toBeInTheDocument();
  });

  it("records a walk-in sale (patientId null), resets, keeps the method and calls onRecorded", async () => {
    renderTab();
    await addDolo();
    fireEvent.click(screen.getByRole("button", { name: "UPI" }));
    fireEvent.change(screen.getByLabelText(/reference/i), { target: { value: "123456789012" } });
    await waitFor(() => expect(record()).toHaveTextContent("₹2.00"));
    fireEvent.click(record());
    await waitFor(() => expect(createSale).toHaveBeenCalledWith(null, [{ itemId: "i1", qty: 1 }], "upi", "123456789012"));
    await waitFor(() => expect(onRecorded).toHaveBeenCalledWith("sale-1"));
    expect(screen.queryByLabelText(/quantity for dolo/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "UPI" })).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(screen.getByLabelText(/scan barcode/i));
  });

  it("Pay later sends a null method", async () => {
    renderTab();
    await addDolo();
    fireEvent.click(screen.getByRole("button", { name: "Pay later" }));
    fireEvent.click(record());
    await waitFor(() => expect(createSale).toHaveBeenCalledWith(null, [{ itemId: "i1", qty: 1 }], null, null));
  });

  it("Ctrl+Enter records the sale", async () => {
    renderTab();
    const qty = await addDolo();
    await waitFor(() => expect(screen.getByTestId("sale-total")).toHaveTextContent("₹2.00"));
    fireEvent.keyDown(qty, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(createSale).toHaveBeenCalledTimes(1));
  });

  it("a failed preview shows a notice and does not block recording", async () => {
    previewFn.mockRejectedValue(new Error("network"));
    renderTab();
    await addDolo();
    expect(await screen.findByText(/price preview unavailable/i)).toBeInTheDocument();
    expect(record()).not.toBeDisabled();
    fireEvent.click(record());
    await waitFor(() => expect(createSale).toHaveBeenCalled());
  });

  it("requires a patient in doctor_dispensary mode", async () => {
    dmode.mode = "doctor_dispensary";
    dmode.confirmed = true;
    renderTab();
    await addDolo();
    expect(screen.getByLabelText(/patient \(required\)/i)).toBeInTheDocument();
    fireEvent.click(record());
    expect(await screen.findByText(/choose the patient for this sale/i)).toBeInTheDocument();
    expect(createSale).not.toHaveBeenCalled();
  });

  it("maps a PATIENT_REQUIRED server refusal to plain text", async () => {
    createSale.mockRejectedValue(new Error("PATIENT_REQUIRED"));
    renderTab();
    await addDolo();
    fireEvent.click(screen.getByRole("button", { name: /choose patient/i }));
    fireEvent.click(record());
    expect(await screen.findByText(/must link every sale to a patient/i)).toBeInTheDocument();
  });

  it("Clear empties the cart", async () => {
    renderTab();
    await addDolo();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^clear$/i })); });
    expect(screen.queryByLabelText(/quantity for dolo/i)).not.toBeInTheDocument();
  });
});
