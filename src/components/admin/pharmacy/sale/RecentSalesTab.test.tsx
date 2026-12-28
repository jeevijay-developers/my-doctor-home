import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import RecentSalesTab from "./RecentSalesTab";
import type { SaleListRow, SalesPage } from "@/lib/pharmacy/sales";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => ({ licenceNo: "KA-1", pharmacistReg: null, loading: false }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
let dispense = true;
const stableProfile = { id: "doc-1", clinic_name: "Care Clinic" };
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: stableProfile, can: (k: string) => k === "pharmacy.view" || dispense }),
}));
const sales = vi.hoisted(() => ({ fetchSalesPage: vi.fn(), fetchSaleDetail: vi.fn(), markSalePaid: vi.fn() }));
vi.mock("@/lib/pharmacy/sales", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/sales")>()), ...sales }));
const disp = vi.hoisted(() => ({ returnSaleLine: vi.fn() }));
vi.mock("@/lib/pharmacy/dispensing", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/dispensing")>()), ...disp }));

const row = (o: Partial<SaleListRow> = {}): SaleListRow => ({
  id: "s1", created_at: "2026-12-03T10:00:00Z", sale_type: "otc", total_amount: 120, gst_amount: 12, payment_status: "paid", payment_method: "cash",
  patient_name: "Asha Rao", label_number: 5, invoice_number: "INV-5", line_count: 3, items: "Paracetamol, Cetirizine", has_returns: false, ...o,
});
const page = (rows: SaleListRow[], o: Partial<SalesPage> = {}): SalesPage => ({
  total: rows.length, sum_total: 1500, sum_gst: 150, unpaid_count: 2, unpaid_amount: 300, rows, ...o,
});
const detail = {
  id: "s1", created_at: "2026-12-03T10:00:00Z", sale_type: "otc", total_amount: 120, gst_amount: 12, payment_status: "paid", payment_method: "cash",
  payment_reference: null, patient_name: "Asha Rao", label_number: 5, invoice_number: "INV-5", prescriber_name: null,
  lines: [{ line_id: "l1", item_id: "i1", name: "Paracetamol", strength: null, form: null, batch_number: "B1", expiry_date: "2027-01-31", qty: 10, unit_price: 12, gst_rate: 12, line_total: 120, returned_qty: 0, returnable_qty: 10 }],
};

const renderTab = (p: Partial<React.ComponentProps<typeof RecentSalesTab>> = {}) =>
  render(<MemoryRouter><RecentSalesTab active focusSaleId={null} onFocusHandled={() => {}} {...p} /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  dispense = true;
  sales.fetchSalesPage.mockResolvedValue(page([row()]));
  sales.fetchSaleDetail.mockResolvedValue(detail);
});

describe("RecentSalesTab", () => {
  it("renders summary and rows", async () => {
    renderTab();
    expect((await screen.findAllByText("Asha Rao")).length).toBeGreaterThan(0);
    expect(screen.getByText(/Pay later: 2 bills/)).toBeInTheDocument();
    expect(screen.getByText("Bills").nextSibling).toHaveTextContent("1");
    expect(sales.fetchSalesPage).toHaveBeenCalledWith("doc-1", { search: "", status: "", from: "", to: "" }, 0);
    expect(screen.getAllByText(/\+1 more/).length).toBeGreaterThan(0);
  });

  it("shows Walk-in and a Returned badge", async () => {
    sales.fetchSalesPage.mockResolvedValue(page([row({ patient_name: null, has_returns: true })]));
    renderTab();
    expect((await screen.findAllByText("Walk-in")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Returned").length).toBeGreaterThan(0);
  });

  it("debounces search and passes status", async () => {
    renderTab();
    await screen.findAllByText("Asha Rao");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(screen.getByLabelText("Search sales"), { target: { value: "asha" } });
    await act(async () => { vi.advanceTimersByTime(350); });
    vi.useRealTimers();
    await waitFor(() => expect(sales.fetchSalesPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ search: "asha" }), 0));
    fireEvent.click(screen.getByRole("button", { name: "Refunded" }));
    await waitFor(() => expect(sales.fetchSalesPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ search: "asha", status: "refunded" }), 0));
  });

  it("clicking the pay later summary filters unpaid", async () => {
    renderTab();
    fireEvent.click(await screen.findByText(/Pay later: 2 bills/));
    await waitFor(() => expect(sales.fetchSalesPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ status: "unpaid" }), 0));
  });

  it("applies a date preset and flags an invalid range without fetching", async () => {
    renderTab();
    await screen.findAllByText("Asha Rao");
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(sales.fetchSalesPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ from: expect.stringMatching(/^\d{4}-/) }), 0));
    const calls = sales.fetchSalesPage.mock.calls.length;
    // Today preset leaves from = to = today, so each edit must be invalid whatever today is.
    // (A From date before today would be a valid range and rightly fetch.)
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2000-01-01" } });
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2999-01-01" } });
    expect(await screen.findByText(/start date must be on or before/i)).toBeInTheDocument();
    expect(sales.fetchSalesPage.mock.calls.length).toBe(calls);
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(screen.queryByText(/start date must be/i)).not.toBeInTheDocument());
  });

  it("pages through results", async () => {
    sales.fetchSalesPage.mockResolvedValue(page([row()], { total: 60 }));
    renderTab();
    await screen.findAllByText("Asha Rao");
    expect(screen.getByText("Showing 1-25 of 60")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(sales.fetchSalesPage).toHaveBeenLastCalledWith("doc-1", expect.anything(), 1));
  });

  it("shows empty state", async () => {
    sales.fetchSalesPage.mockResolvedValue(page([], { unpaid_count: 0 }));
    renderTab();
    expect(await screen.findByText("No sales match these filters")).toBeInTheDocument();
  });

  it("shows error and retries", async () => {
    sales.fetchSalesPage.mockRejectedValueOnce(new Error("boom"));
    renderTab();
    expect(await screen.findByText("boom")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect((await screen.findAllByText("Asha Rao")).length).toBeGreaterThan(0);
  });

  it("opens the focused sale once and reports it handled", async () => {
    const handled = vi.fn();
    const { rerender } = renderTab({ focusSaleId: "s1", onFocusHandled: handled });
    expect(await screen.findByText(/Bill INV-5/)).toBeInTheDocument();
    expect(handled).toHaveBeenCalledTimes(1);
    expect(sales.fetchSaleDetail).toHaveBeenCalledTimes(1);
    rerender(<MemoryRouter><RecentSalesTab active focusSaleId={null} onFocusHandled={handled} /></MemoryRouter>);
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it("opens detail from a row", async () => {
    renderTab();
    fireEvent.click((await screen.findAllByRole("button", { name: /View sale/ }))[0]);
    const dlg = await screen.findByRole("dialog");
    expect(await within(dlg).findByText("Paracetamol")).toBeInTheDocument();
  });

  it("hides return and mark-paid without dispense permission", async () => {
    dispense = false;
    sales.fetchSaleDetail.mockResolvedValue({ ...detail, payment_status: "unpaid" });
    renderTab();
    fireEvent.click((await screen.findAllByRole("button", { name: /View sale/ }))[0]);
    await screen.findByText("Paracetamol");
    expect(screen.getByRole("button", { name: "Print bill" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Return items" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as paid" })).not.toBeInTheDocument();
  });

  it("offers a link to the Pay later tab next to the filter chip", async () => {
    const onOpenPayLater = vi.fn();
    renderTab({ onOpenPayLater });
    fireEvent.click(await screen.findByRole("button", { name: "View by customer" }));
    expect(onOpenPayLater).toHaveBeenCalled();
  });
});
