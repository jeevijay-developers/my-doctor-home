import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PharmacyReportsPage from "./PharmacyReportsPage";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
let perms = new Set<string>();
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: true, loading: false }) }));
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile, can: (k: string) => perms.has(k) }) }));

const rep = vi.hoisted(() => ({
  fetchSalesReport: vi.fn(), fetchGstSummary: vi.fn(), fetchHsnSummary: vi.fn(), fetchTopItems: vi.fn(), fetchSalesByPayment: vi.fn(),
  fetchMarginReport: vi.fn(), fetchMarginTotals: vi.fn(), fetchExpiryLoss: vi.fn(), fetchExpiryLossTotals: vi.fn(), fetchPurchaseSummary: vi.fn(),
}));
vi.mock("@/lib/pharmacy/reports", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/reports")>()), ...rep }));
const csv = vi.hoisted(() => ({ downloadCsv: vi.fn() }));
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()), ...csv }));

const day = (period: string, net: number) => ({ period, bills: 2, gross_sales: net, returns_amount: 0, net_sales: net, gst_collected: 10, items_sold: 4 });

const openTab = async (name: RegExp | string) => {
  const t = await screen.findByRole("tab", { name });
  t.focus();
  fireEvent.click(t);
};

describe("PharmacyReportsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms = new Set(["pharmacy.view"]);
    rep.fetchSalesReport.mockResolvedValue([day("2026-12-01", 1000), day("2026-12-02", 500)]);
    rep.fetchGstSummary.mockResolvedValue([{ rate_percent: 12, taxable_value: 100, gst_amount: 12, cgst_amount: 6, sgst_amount: 6, lines: 2, returns_taxable_value: 0, returns_gst_amount: 0 }]);
    rep.fetchHsnSummary.mockResolvedValue([{ hsn_code: null, rate_percent: 12, quantity: 5, taxable_value: 100, gst_amount: 12 }]);
    rep.fetchTopItems.mockResolvedValue([{ item_id: "i1", name: "Paracetamol", strength: "650", quantity: 10, revenue: 200 }]);
    rep.fetchSalesByPayment.mockResolvedValue([{ payment_method: "upi", bills: 2, gross_sales: 300, returns_amount: 0, net_sales: 300 }]);
    rep.fetchMarginTotals.mockResolvedValue({ quantity: 5, revenue_ex_gst: 1000, cost: 600, margin: 400, margin_percent: 40 });
    rep.fetchMarginReport.mockResolvedValue([{ item_id: "i1", name: "Paracetamol", quantity: 5, revenue_ex_gst: 1000, cost: 600, margin: 400, margin_percent: 40 }]);
    rep.fetchExpiryLoss.mockResolvedValue([]);
    rep.fetchExpiryLossTotals.mockResolvedValue({ items: 0, batches: 0, quantity: 0, cost_lost: 0 });
    rep.fetchPurchaseSummary.mockResolvedValue([{ supplier_id: "s1", supplier_name: "Acme Pharma", grns: 1, items_received: 2, quantity_received: 30, value_at_cost: 900 }]);
  });

  it("view-only users see the four general tabs and no manager tabs or cost KPIs", async () => {
    render(<PharmacyReportsPage />);
    for (const n of ["Sales", "GST", "Top items", "Payments"]) expect(await screen.findByRole("tab", { name: n })).toBeInTheDocument();
    for (const n of ["Margin", "Purchases", "Expiry loss"]) expect(screen.queryByRole("tab", { name: n })).toBeNull();
    expect(rep.fetchMarginTotals).not.toHaveBeenCalled();
    expect(await screen.findByTestId("report-kpis")).not.toHaveTextContent("Cost of goods sold");
  });

  it("shows KPIs in en-IN rupees and the sales table with totals", async () => {
    render(<PharmacyReportsPage />);
    const kpis = await screen.findByTestId("report-kpis");
    await waitFor(() => expect(kpis).toHaveTextContent("₹1,500"));
    expect(kpis).toHaveTextContent("Average bill");
    expect(kpis).toHaveTextContent("₹375"); // 1500 / 4 bills
    expect(await screen.findByRole("img", { name: /Net sales by day/ })).toBeInTheDocument();
  });

  it("purchase-only staff get Purchases but not Margin or Expiry loss", async () => {
    perms = new Set(["pharmacy.view", "pharmacy.purchase"]);
    render(<PharmacyReportsPage />);
    await openTab("Purchases");
    expect((await screen.findAllByText("Acme Pharma")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("tab", { name: "Margin" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Expiry loss" })).toBeNull();
  });

  it("managers see all tabs, cost KPIs and the margin report", async () => {
    perms = new Set(["pharmacy.view", "pharmacy.manage"]);
    render(<PharmacyReportsPage />);
    const kpis = await screen.findByTestId("report-kpis");
    await waitFor(() => expect(kpis).toHaveTextContent("40%"));
    expect(kpis).toHaveTextContent("Cost of goods sold");
    await openTab("Margin");
    expect((await screen.findAllByText("Paracetamol")).length).toBeGreaterThan(0);
    expect(screen.getByText(/current batch cost/i, { selector: "p" })).toBeInTheDocument();
    await openTab("Expiry loss");
    expect(await screen.findByText(/No expired stock was written off/)).toBeInTheDocument();
  });

  it("validates the range before applying it", async () => {
    render(<PharmacyReportsPage />);
    await screen.findByTestId("report-kpis");
    const [from, to] = screen.getAllByDisplayValue(/^\d{4}-\d{2}-\d{2}$/);
    fireEvent.change(from, { target: { value: "2026-12-10" } });
    fireEvent.change(to, { target: { value: "2026-12-01" } });
    const calls = rep.fetchSalesReport.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/on or before/);
    expect(rep.fetchSalesReport.mock.calls.length).toBe(calls);

    fireEvent.change(from, { target: { value: "2025-01-01" } });
    fireEvent.change(to, { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/366/);
  });

  it("applies a valid range and reloads", async () => {
    render(<PharmacyReportsPage />);
    await screen.findByTestId("report-kpis");
    const [from, to] = screen.getAllByDisplayValue(/^\d{4}-\d{2}-\d{2}$/);
    fireEvent.change(from, { target: { value: "2026-11-01" } });
    fireEvent.change(to, { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(rep.fetchSalesReport).toHaveBeenLastCalledWith("doc-1", { from: "2026-11-01", to: "2026-11-30" }, "day"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("exports the current report as CSV", async () => {
    render(<PharmacyReportsPage />);
    await screen.findByRole("img", { name: /Net sales by day/ });
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    expect(csv.downloadCsv).toHaveBeenCalledTimes(1);
    expect(csv.downloadCsv.mock.calls[0][0]).toMatch(/^pharmacy-sales-day-\d{4}-\d{2}-\d{2}_to_/);
    expect(csv.downloadCsv.mock.calls[0][1]).toContain("Total,4,1500.00");
  });

  it("shows an error with retry, then recovers", async () => {
    rep.fetchGstSummary.mockRejectedValueOnce(new Error("Could not load the report. Please try again."));
    render(<PharmacyReportsPage />);
    await openTab("GST");
    expect(await screen.findByText(/Could not load the report/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    expect((await screen.findAllByText("12%")).length).toBeGreaterThan(0);
    expect(screen.getByText(/assumes intra-state/)).toBeInTheDocument();
    expect(screen.getAllByText("No HSN").length).toBeGreaterThan(0);
  });

  it("shows an empty state", async () => {
    rep.fetchSalesByPayment.mockResolvedValue([]);
    render(<PharmacyReportsPage />);
    await openTab("Payments");
    expect(await screen.findByText("No data for this date range.")).toBeInTheDocument();
  });

  it("top items: switching to quantity re-queries", async () => {
    render(<PharmacyReportsPage />);
    await openTab("Top items");
    await screen.findAllByText("Paracetamol 650");
    fireEvent.click(screen.getByRole("button", { name: "By quantity" }));
    await waitFor(() => expect(rep.fetchTopItems).toHaveBeenLastCalledWith("doc-1", expect.anything(), "quantity", 20));
  });
});
