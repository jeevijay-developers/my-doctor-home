import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SaleDetailDialog from "./SaleDetailDialog";
import type { SaleDetail, SaleDetailLine } from "@/lib/pharmacy/sales";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const licence = vi.hoisted(() => ({ value: { licenceNo: "KA-1", pharmacistReg: "R-9", loading: false } as { licenceNo: string | null; pharmacistReg: string | null; loading: boolean } }));
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => licence.value }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const sales = vi.hoisted(() => ({ fetchSaleDetail: vi.fn(), markSalePaid: vi.fn() }));
vi.mock("@/lib/pharmacy/sales", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/sales")>()), ...sales }));
const disp = vi.hoisted(() => ({ returnSaleLine: vi.fn() }));
vi.mock("@/lib/pharmacy/dispensing", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/dispensing")>()), ...disp }));
const receipt = vi.hoisted(() => ({ printSaleReceipt: vi.fn() }));
vi.mock("@/lib/pharmacy/saleReceipt", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/saleReceipt")>()), ...receipt }));

const line = (o: Partial<SaleDetailLine>): SaleDetailLine => ({
  line_id: "l1", item_id: "i1", name: "Paracetamol", strength: null, form: null, batch_number: "B1", expiry_date: "2027-01-31",
  qty: 10, unit_price: 12, gst_rate: 12, line_total: 120, returned_qty: 0, returnable_qty: 10, ...o,
});
const base: SaleDetail = {
  id: "s1", created_at: "2026-12-03T10:00:00Z", sale_type: "otc", total_amount: 200, gst_amount: 20, payment_status: "paid", payment_method: "cash",
  payment_reference: null, patient_name: "Asha Rao", label_number: 5, invoice_number: "INV-5", prescriber_name: "Dr. Mehta",
  lines: [line({}), line({ line_id: "l2", item_id: "i2", name: "Cetirizine", qty: 5, unit_price: 16, line_total: 80, returnable_qty: 5 }), line({ line_id: "l3", name: "Zinc", returnable_qty: 0, returned_qty: 10 })],
};

const onChanged = vi.fn();
const renderDlg = (canDispense = true) =>
  render(<MemoryRouter><SaleDetailDialog saleId="s1" onClose={() => {}} canDispense={canDispense} clinic={{ name: "Care" }} onChanged={onChanged} /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  licence.value = { licenceNo: "KA-1", pharmacistReg: "R-9", loading: false };
  sales.fetchSaleDetail.mockResolvedValue(base);
  disp.returnSaleLine.mockResolvedValue(undefined);
  sales.markSalePaid.mockResolvedValue(undefined);
});

describe("SaleDetailDialog", () => {
  it("shows header, lines and totals", async () => {
    renderDlg();
    expect(await screen.findByText("Paracetamol")).toBeInTheDocument();
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByText("Dr. Mehta")).toBeInTheDocument();
    expect(screen.getByText(/Total: ₹200\.00/)).toBeInTheDocument();
    expect(screen.getByText(/GST included: ₹20\.00/)).toBeInTheDocument();
  });

  it("caps return quantity, disables fully returned lines, Return all fills the caps", async () => {
    renderDlg();
    fireEvent.click(await screen.findByRole("button", { name: "Return items" }));
    const para = screen.getByLabelText("Return quantity for Paracetamol") as HTMLInputElement;
    fireEvent.change(para, { target: { value: "99" } });
    expect(para.value).toBe("10");
    expect(screen.getByLabelText("Return quantity for Zinc")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Return all" }));
    expect((screen.getByLabelText("Return quantity for Cetirizine") as HTMLInputElement).value).toBe("5");
    expect(screen.getByText("₹200.00")).toBeInTheDocument();
  });

  it("requires a reason, then returns lines sequentially", async () => {
    renderDlg();
    fireEvent.click(await screen.findByRole("button", { name: "Return items" }));
    fireEvent.click(screen.getByRole("button", { name: "Return all" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm return" }));
    expect(await screen.findByText(/reason/i, { selector: "p" })).toBeInTheDocument();
    expect(disp.returnSaleLine).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Wrong item" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm return" }));
    await waitFor(() => expect(disp.returnSaleLine).toHaveBeenCalledTimes(2));
    expect(disp.returnSaleLine).toHaveBeenNthCalledWith(1, "l1", 10, "Wrong item");
    expect(disp.returnSaleLine).toHaveBeenNthCalledWith(2, "l2", 5, "Wrong item");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(sales.fetchSaleDetail).toHaveBeenCalledTimes(2);
  });

  it("stops at the first failing line and shows the error", async () => {
    disp.returnSaleLine.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("boom"));
    renderDlg();
    fireEvent.click(await screen.findByRole("button", { name: "Return items" }));
    fireEvent.click(screen.getByRole("button", { name: "Return all" }));
    fireEvent.change(screen.getByLabelText("Return quantity for Cetirizine"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Damaged/expired" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm return" }));
    expect(await screen.findByText(/Cetirizine: boom/)).toBeInTheDocument();
    expect(disp.returnSaleLine).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalled();
  });

  it("marks a pay-later sale as paid with method and reference", async () => {
    sales.fetchSaleDetail.mockResolvedValue({ ...base, payment_status: "unpaid", payment_method: null });
    renderDlg();
    await screen.findByText("Paracetamol");
    fireEvent.click(screen.getByRole("button", { name: "UPI" }));
    fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: "123456789012" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark as paid" }));
    await waitFor(() => expect(sales.markSalePaid).toHaveBeenCalledWith("s1", "upi", "123456789012"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("does not offer mark-paid for a paid sale", async () => {
    renderDlg();
    await screen.findByText("Paracetamol");
    expect(screen.queryByRole("button", { name: "Mark as paid" })).not.toBeInTheDocument();
  });

  it("prints the bill", async () => {
    renderDlg();
    fireEvent.click(await screen.findByRole("button", { name: "Print bill" }));
    expect(receipt.printSaleReceipt).toHaveBeenCalledTimes(1);
    expect(receipt.printSaleReceipt.mock.calls[0][0]).toContain("INV-5");
  });

  it("shows no licence notice when the licence is set, and prints it on the bill", async () => {
    renderDlg();
    fireEvent.click(await screen.findByRole("button", { name: "Print bill" }));
    expect(screen.queryByTestId("licence-notice")).not.toBeInTheDocument();
    const html = receipt.printSaleReceipt.mock.calls[0][0] as string;
    expect(html).toContain("Drug Licence No: KA-1");
    expect(html).toContain("Reg. R-9");
  });

  it("shows a non-blocking notice linking to Compliance when the licence is missing", async () => {
    licence.value = { licenceNo: null, pharmacistReg: null, loading: false };
    renderDlg();
    await screen.findByText("Paracetamol");
    expect(screen.getByTestId("licence-notice")).toHaveTextContent("Your drug licence number is not set, so it will not print on bills.");
    expect(screen.getByRole("link", { name: /add it in compliance/i })).toHaveAttribute("href", "/admin/pharmacy/compliance");
    fireEvent.click(screen.getByRole("button", { name: "Print bill" }));
    expect(receipt.printSaleReceipt.mock.calls[0][0]).not.toContain("Drug Licence");
  });

  it("does not flash the notice while the licence is loading", async () => {
    licence.value = { licenceNo: null, pharmacistReg: null, loading: true };
    renderDlg();
    await screen.findByText("Paracetamol");
    expect(screen.queryByTestId("licence-notice")).not.toBeInTheDocument();
  });
});
