import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import OutstandingTab from "./OutstandingTab";
import type { Outstanding } from "@/lib/pharmacy/outstanding";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => ({ licenceNo: "KA-1", pharmacistReg: null, loading: false }) }));
let dispense = true;
const stableProfile = { id: "doc-1", clinic_name: "Care Clinic" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile, can: () => dispense }) }));
const out = vi.hoisted(() => ({ fetchOutstanding: vi.fn(), collectBills: vi.fn() }));
vi.mock("@/lib/pharmacy/outstanding", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/outstanding")>()), ...out }));
const sales = vi.hoisted(() => ({ fetchSaleDetail: vi.fn(), markSalePaid: vi.fn() }));
vi.mock("@/lib/pharmacy/sales", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/sales")>()), ...sales }));
const inv = vi.hoisted(() => ({ downloadCsv: vi.fn() }));
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()), ...inv }));

const data = (o: Partial<Outstanding> = {}): Outstanding => ({
  total_amount: 800, bill_count: 3, customer_count: 2, oldest_days: 40,
  aging: { d0_7: { count: 1, amount: 100 }, d8_30: { count: 1, amount: 200 }, d31_plus: { count: 1, amount: 500 } },
  truncated: false,
  customers: [
    { key: "c2", patient_id: null, name: "Ravi", phone: "12345", bill_count: 1, total: 100, oldest_at: null, oldest_days: 3,
      bills: [{ id: "b3", label_number: 3, invoice_number: null, created_at: "2026-12-01T10:00:00Z", days: 3, amount: 100 }] },
    { key: "c1", patient_id: "p1", name: "Asha Rao", phone: "9876543210", bill_count: 2, total: 700, oldest_at: null, oldest_days: 40,
      bills: [
        { id: "b1", label_number: 1, invoice_number: "INV-1", created_at: "2026-10-24T10:00:00Z", days: 40, amount: 500 },
        { id: "b2", label_number: 2, invoice_number: "INV-2", created_at: "2026-11-20T10:00:00Z", days: 13, amount: 200 },
      ] },
  ],
  ...o,
});
const renderTab = (p: Partial<React.ComponentProps<typeof OutstandingTab>> = {}) =>
  render(<MemoryRouter><OutstandingTab active {...p} /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  dispense = true;
  out.fetchOutstanding.mockResolvedValue(data());
  sales.fetchSaleDetail.mockResolvedValue({
    id: "b1", created_at: "2026-10-24T10:00:00Z", sale_type: "otc", total_amount: 500, gst_amount: 5, payment_status: "unpaid", payment_method: null,
    payment_reference: null, patient_name: "Asha Rao", label_number: 1, invoice_number: "INV-1", prescriber_name: null, lines: [],
  });
});

describe("OutstandingTab", () => {
  it("does not fetch while inactive", () => {
    renderTab({ active: false });
    expect(out.fetchOutstanding).not.toHaveBeenCalled();
  });

  it("shows the summary, ageing in words, and customers sorted by total", async () => {
    const onBillCount = vi.fn();
    renderTab({ onBillCount });
    expect(await screen.findByText("Total outstanding")).toBeInTheDocument();
    expect(out.fetchOutstanding).toHaveBeenCalledWith("doc-1");
    expect(screen.getByText(/0-7 days:/).parentElement).toHaveTextContent("1 bill, ₹100.00");
    expect(screen.getByText(/31\+ days:/).parentElement).toHaveTextContent("1 bill, ₹500.00");
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]).getByText("Asha Rao")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Ravi")).toBeInTheDocument();
    expect(onBillCount).toHaveBeenCalledWith(3);
  });

  it("shows the empty state", async () => {
    out.fetchOutstanding.mockResolvedValue(data({ bill_count: 0, customer_count: 0, customers: [], total_amount: 0 }));
    renderTab();
    expect(await screen.findByText("Nothing outstanding. Every bill is paid.")).toBeInTheDocument();
  });

  it("shows an error with Retry", async () => {
    out.fetchOutstanding.mockRejectedValueOnce(new Error("FORBIDDEN"));
    renderTab();
    expect(await screen.findByRole("alert")).toHaveTextContent(/permission/i);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Total outstanding")).toBeInTheDocument();
  });

  it("filters customers by name or phone", async () => {
    renderTab();
    await screen.findByText("Total outstanding");
    fireEvent.change(screen.getByLabelText("Search customers"), { target: { value: "98765" } });
    expect(screen.getAllByText("Asha Rao").length).toBeGreaterThan(0);
    expect(screen.queryByText("Ravi")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search customers"), { target: { value: "zzz" } });
    expect(screen.getByText("No customers match this search")).toBeInTheDocument();
  });

  it("notes a truncated list", async () => {
    out.fetchOutstanding.mockResolvedValue(data({ truncated: true }));
    renderTab();
    expect(await screen.findByText("Showing the 200 largest balances")).toBeInTheDocument();
  });

  it("links WhatsApp only for Indian mobiles", async () => {
    renderTab();
    await screen.findByText("Total outstanding");
    const links = screen.getAllByRole("link", { name: /remind .* on whatsapp/i });
    expect(links.every((l) => l.getAttribute("aria-label")?.includes("Asha Rao"))).toBe(true);
    expect(links[0].getAttribute("href")).toMatch(/^https:\/\/wa\.me\/919876543210\?text=Hello%20Asha%20Rao/);
    expect(screen.queryByRole("link", { name: /remind ravi/i })).not.toBeInTheDocument();
  });

  it("expands a customer's bills and opens a bill", async () => {
    renderTab();
    await screen.findByText("Total outstanding");
    fireEvent.click(screen.getAllByRole("button", { name: "Show bills of Asha Rao" })[0]);
    fireEvent.click((await screen.findAllByText("INV-1"))[0]);
    await waitFor(() => expect(sales.fetchSaleDetail).toHaveBeenCalledWith("b1"));
  });

  it("collects, then refreshes", async () => {
    out.collectBills.mockResolvedValue(2);
    renderTab();
    await screen.findByText("Total outstanding");
    fireEvent.click(screen.getAllByRole("button", { name: "Collect from Asha Rao" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: /^Collect ₹700/ }));
    await waitFor(() => expect(out.collectBills).toHaveBeenCalledWith(["b1", "b2"], "cash"));
    await waitFor(() => expect(out.fetchOutstanding).toHaveBeenCalledTimes(2));
  });

  it("hides Collect without pharmacy.dispense", async () => {
    dispense = false;
    renderTab();
    await screen.findByText("Total outstanding");
    expect(screen.queryByRole("button", { name: /Collect from/ })).not.toBeInTheDocument();
  });

  it("exports the customers as CSV", async () => {
    renderTab();
    await screen.findByText("Total outstanding");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(inv.downloadCsv).toHaveBeenCalledTimes(1);
    expect(inv.downloadCsv.mock.calls[0][1]).toContain("Asha Rao");
  });
});
