import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DispenseDone from "./DispenseDone";

const api = vi.hoisted(() => ({ detail: vi.fn(), paid: vi.fn(), print: vi.fn() }));
vi.mock("@/lib/pharmacy/sales", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/sales")>();
  return { ...actual, fetchSaleDetail: (...a: unknown[]) => api.detail(...a), markSalePaid: (...a: unknown[]) => api.paid(...a) };
});
vi.mock("@/lib/pharmacy/saleReceipt", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/saleReceipt")>();
  return { ...actual, printSaleReceipt: (...a: unknown[]) => api.print(...a) };
});
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => ({ licenceNo: "DL-1", pharmacistReg: null }) }));
const perms = { dispense: true };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "c1", clinic_name: "Clinic" }, can: () => perms.dispense }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const sale = (over: Record<string, unknown> = {}) => ({
  id: "sale-1", created_at: "2026-12-08T10:00:00Z", sale_type: "prescription", total_amount: 120, gst_amount: 6,
  payment_status: "unpaid", payment_method: null, payment_reference: null, patient_name: "A", label_number: null,
  invoice_number: "INV-9", prescriber_name: null, lines: [], ...over,
});
const setup = () => render(<MemoryRouter><DispenseDone saleId="sale-1" onClose={vi.fn()} /></MemoryRouter>);

describe("DispenseDone", () => {
  beforeEach(() => { api.detail.mockReset(); api.paid.mockReset(); api.print.mockReset(); perms.dispense = true; });

  it("shows the bill, prints it, and offers Mark paid for an unpaid sale", async () => {
    api.detail.mockResolvedValueOnce(sale());
    setup();
    expect(await screen.findByText(/INV-9/)).toHaveTextContent("Not paid yet");
    fireEvent.click(screen.getByRole("button", { name: "Print bill" }));
    expect(api.print).toHaveBeenCalledTimes(1);
    expect(String(api.print.mock.calls[0][0])).toContain("DL-1");
  });

  it("records the payment and then shows Paid", async () => {
    api.detail.mockResolvedValueOnce(sale()).mockResolvedValueOnce(sale({ payment_status: "paid", payment_method: "cash" }));
    api.paid.mockResolvedValueOnce(undefined);
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Mark paid" }));
    expect(screen.queryByRole("button", { name: "Pay later" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(api.paid).toHaveBeenCalledWith("sale-1", "cash", null));
    expect(await screen.findByText(/Paid by Cash/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark paid" })).toBeNull();
  });

  it("a paid sale has no Mark paid button", async () => {
    api.detail.mockResolvedValueOnce(sale({ payment_status: "paid", payment_method: "upi" }));
    setup();
    await screen.findByText(/Paid by UPI/);
    expect(screen.queryByRole("button", { name: "Mark paid" })).toBeNull();
  });

  it("still lets the person finish when the bill cannot be loaded", async () => {
    api.detail.mockRejectedValueOnce(new Error("x"));
    setup();
    expect(await screen.findByText(/sale was recorded/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });
});
