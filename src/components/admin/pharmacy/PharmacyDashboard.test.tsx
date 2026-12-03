import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PharmacyDashboard from "./PharmacyDashboard";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
let permissions = new Set<string>();
let access = { visible: true, loading: false };
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doc-1" }, can: (p: string) => permissions.has(p) }),
}));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/lib/pharmacy/inventory", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/inventory")>()),
  fetchReorderAlerts: vi.fn().mockResolvedValue([{ itemId: "i1" }, { itemId: "i2" }]),
  fetchBatches: vi.fn().mockResolvedValue([
    { stock_qty: 5, expiry_date: "2000-01-01" },
    { stock_qty: 5, expiry_date: "2999-01-01" },
  ]),
}));

const reports = vi.hoisted(() => ({
  fetchReportOverview: vi.fn(),
  fetchSalesReport: vi.fn().mockResolvedValue([]),
  fetchTopItems: vi.fn().mockResolvedValue([]),
  fetchSalesByPayment: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/pharmacy/reports", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/reports")>()), ...reports }));

const renderIt = () => render(<MemoryRouter><PharmacyDashboard /></MemoryRouter>);

describe("PharmacyDashboard", () => {
  beforeEach(() => {
    access = { visible: true, loading: false };
    permissions = new Set(["pharmacy.view"]);
    reports.fetchReportOverview.mockReset();
    reports.fetchReportOverview.mockResolvedValue({ today_sales: 1250, today_bills: 1, last7_sales: 9000, last7_bills: 8, month_sales: 123456, month_bills: 40 });
  });

  it("links to the pharmacy pages the user may open, without recall for view-only users", () => {
    renderIt();
    expect(screen.getByRole("heading", { name: "Pharmacy" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Inventory/ })).toHaveAttribute("href", "/admin/pharmacy/inventory");
    expect(screen.queryByRole("link", { name: /Batch recall/ })).toBeNull();
  });

  it("shows the recall link to users who can manage", () => {
    permissions = new Set(["pharmacy.view", "pharmacy.manage"]);
    renderIt();
    expect(screen.getByRole("link", { name: /Batch recall/ })).toHaveAttribute("href", "/admin/pharmacy/recall");
  });

  it("shows headline numbers", async () => {
    renderIt();
    const box = await screen.findByTestId("pharmacy-headline");
    await waitFor(() => expect(box).toHaveTextContent("2"));
    expect(box).toHaveTextContent("Expired batches with stock");
  });

  it("shows sales overview cards in rupees", async () => {
    renderIt();
    const box = await screen.findByTestId("pharmacy-sales-overview");
    expect(box).toHaveTextContent("₹1,250");
    expect(box).toHaveTextContent("₹1,23,456");
    expect(box).toHaveTextContent("Today sales, 1 bill");
    expect(screen.getByRole("link", { name: /Reports/ })).toHaveAttribute("href", "/admin/pharmacy/reports");
  });

  it("keeps working when the overview fails", async () => {
    reports.fetchReportOverview.mockRejectedValue(new Error("FORBIDDEN"));
    renderIt();
    await screen.findByTestId("pharmacy-headline");
    await waitFor(() => expect(reports.fetchReportOverview).toHaveBeenCalled());
    expect(screen.queryByTestId("pharmacy-sales-overview")).toBeNull();
    expect(screen.getByRole("link", { name: /Inventory/ })).toBeInTheDocument();
  });

  it("explains when pharmacy is not available", () => {
    access = { visible: false, loading: false };
    renderIt();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });
});
