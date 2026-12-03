import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import {
  defaultRange, expiryLossToCsv, fetchMarginReport, fetchReportOverview, fetchSalesReport, financialYearStart, gstToCsv, hsnToCsv, marginToCsv,
  paymentsToCsv, purchasesToCsv, reportErrorMessage, reportFilename, salesToCsv, salesTotals, sharePercent, topItemsToCsv, validateRange,
} from "./reports";

// 10:00 IST on the given date
const ist = (d: string) => new Date(`${d}T04:30:00Z`);

describe("defaultRange (IST)", () => {
  it("today / last 7 / last 30", () => {
    const now = ist("2026-12-04");
    expect(defaultRange("today", now)).toEqual({ from: "2026-12-04", to: "2026-12-04" });
    expect(defaultRange("last7", now)).toEqual({ from: "2026-11-28", to: "2026-12-04" });
    expect(defaultRange("last30", now)).toEqual({ from: "2026-11-05", to: "2026-12-04" });
  });
  it("uses the IST day, not the UTC day, just after midnight IST", () => {
    expect(defaultRange("today", new Date("2026-12-03T19:00:00Z")).to).toBe("2026-12-04");
  });
  it("this month and last month, including a January rollover and a leap February", () => {
    expect(defaultRange("thisMonth", ist("2026-12-04"))).toEqual({ from: "2026-12-01", to: "2026-12-04" });
    expect(defaultRange("lastMonth", ist("2026-12-04"))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(defaultRange("lastMonth", ist("2027-01-10"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(defaultRange("lastMonth", ist("2028-03-02"))).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
  it("financial year runs 1 April to 31 March, across the year boundary", () => {
    expect(financialYearStart("2026-12-04")).toBe("2026-04-01");
    expect(financialYearStart("2027-03-31")).toBe("2026-04-01");
    expect(financialYearStart("2027-04-01")).toBe("2027-04-01");
    expect(defaultRange("thisFy", ist("2027-02-15"))).toEqual({ from: "2026-04-01", to: "2027-02-15" });
  });
  it("every preset passes the server's rules", () => {
    for (const p of ["today", "last7", "last30", "thisMonth", "lastMonth", "thisFy"] as const) {
      const r = defaultRange(p, ist("2027-03-31"));
      expect(validateRange(r.from, r.to)).toBeNull();
    }
  });
});

describe("validateRange", () => {
  it("accepts a single day and exactly 366 days", () => {
    expect(validateRange("2026-12-01", "2026-12-01")).toBeNull();
    expect(validateRange("2026-01-01", "2027-01-01")).toBeNull(); // 366 days inclusive
  });
  it("rejects blank, reversed, invalid and too wide ranges", () => {
    expect(validateRange("", "2026-12-01")).toMatch(/both/);
    expect(validateRange("2026-12-02", "2026-12-01")).toMatch(/on or before/);
    expect(validateRange("2026-02-30", "2026-03-01")).toMatch(/valid/);
    expect(validateRange("2026-01-01", "2027-01-02")).toMatch(/366/);
  });
});

describe("reportErrorMessage", () => {
  it("maps the server codes and falls back", () => {
    expect(reportErrorMessage({ message: "FORBIDDEN" })).toMatch(/permission/);
    expect(reportErrorMessage({ message: "INVALID_DATE_RANGE" })).toMatch(/not valid/);
    expect(reportErrorMessage({ message: "RANGE_TOO_WIDE" })).toMatch(/366/);
    expect(reportErrorMessage(new Error("boom"))).toMatch(/Could not load/);
  });
});

describe("fetchers", () => {
  beforeEach(() => rpc.mockReset());
  it("coerces numeric strings and passes the arguments", async () => {
    rpc.mockResolvedValue({ data: [{ period: "2026-12-01", bills: "3", gross_sales: "100.50", returns_amount: "0", net_sales: "100.50", gst_collected: "10.05", items_sold: "7" }], error: null });
    const rows = await fetchSalesReport("d1", { from: "2026-12-01", to: "2026-12-02" }, "day");
    expect(rows[0]).toMatchObject({ bills: 3, gross_sales: 100.5, items_sold: 7 });
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_sales_report", { _doctor_id: "d1", _from: "2026-12-01", _to: "2026-12-02", _group: "day" });
  });
  it("keeps a null margin percent null", async () => {
    rpc.mockResolvedValue({ data: [{ item_id: "i", name: "X", quantity: "1", revenue_ex_gst: "0", cost: "5", margin: "-5", margin_percent: null }], error: null });
    expect((await fetchMarginReport("d1", { from: "a", to: "b" }))[0].margin_percent).toBeNull();
  });
  it("maps server errors to friendly messages", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "RANGE_TOO_WIDE" } });
    await expect(fetchSalesReport("d1", { from: "a", to: "b" }, "day")).rejects.toThrow(/366/);
  });
  it("overview returns null when there is no row", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await fetchReportOverview("d1")).toBeNull();
  });
});

describe("totals", () => {
  it("sums without float noise and computes the average bill", () => {
    const t = salesTotals([
      { period: "a", bills: 1, gross_sales: 0.1, returns_amount: 0, net_sales: 0.1, gst_collected: 0, items_sold: 1 },
      { period: "b", bills: 2, gross_sales: 0.2, returns_amount: 0, net_sales: 0.2, gst_collected: 0, items_sold: 1 },
    ]);
    expect(t.net_sales).toBe(0.3);
    expect(t.average_bill).toBe(0.1);
    expect(salesTotals([]).average_bill).toBe(0);
  });
  it("sharePercent guards a zero whole", () => {
    expect(sharePercent(1, 0)).toBe(0);
    expect(sharePercent(1, 3)).toBe(33.3);
  });
});

describe("CSV builders", () => {
  it("sales: 2-decimal money, no symbol, totals row", () => {
    const csv = salesToCsv([{ period: "2026-12-01", bills: 2, gross_sales: 100, returns_amount: 10, net_sales: 90, gst_collected: 8.5, items_sold: 5 }], "day");
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Date,Bills,Gross sales (incl. GST),Returns,Net sales (incl. GST),GST collected,Items sold");
    expect(lines[1]).toBe("2026-12-01,2,100.00,10.00,90.00,8.50,5");
    expect(lines[2]).toBe("Total,2,100.00,10.00,90.00,8.50,5");
    expect(csv).not.toContain("₹");
  });
  it("escapes commas, quotes and formula starters in item names", () => {
    const csv = topItemsToCsv([{ item_id: "1", name: 'Cough "Syrup", 100ml', strength: null, quantity: 3, revenue: 10 }, { item_id: "2", name: "=cmd()", strength: "5mg", quantity: 1, revenue: 1 }]);
    expect(csv).toContain('"Cough ""Syrup"", 100ml"');
    expect(csv).toContain("'=cmd() 5mg");
  });
  it("gst notes the intra-state assumption; hsn labels a missing code", () => {
    expect(gstToCsv([{ rate_percent: 12, taxable_value: 100, gst_amount: 12, cgst_amount: 6, sgst_amount: 6, lines: 1, returns_taxable_value: 0, returns_gst_amount: 0 }])).toContain("assumes intra-state");
    expect(hsnToCsv([{ hsn_code: null, rate_percent: 5, quantity: 2, taxable_value: 10, gst_amount: 0.5 }])).toContain("No HSN,5,2,10.00,0.50");
  });
  it("payments, margin, expiry, purchases", () => {
    expect(paymentsToCsv([{ payment_method: "upi", bills: 1, gross_sales: 5, returns_amount: 0, net_sales: 5 }])).toContain("UPI,1,5.00,0.00,5.00");
    expect(marginToCsv([{ item_id: "i", name: "A", quantity: 1, revenue_ex_gst: 10, cost: 6, margin: 4, margin_percent: null }], null)).toContain("A,1,10.00,6.00,4.00,");
    expect(expiryLossToCsv([{ item_id: "i", name: "A", strength: null, batches: 1, quantity: 2, cost_lost: 3 }], { items: 1, batches: 1, quantity: 2, cost_lost: 3 })).toContain("Total,1,2,3.00");
    expect(purchasesToCsv([{ supplier_id: null, supplier_name: null, grns: 1, items_received: 2, quantity_received: 3, value_at_cost: 4 }])).toContain("No supplier,1,2,3,4.00");
  });
  it("file name carries the range", () => {
    expect(reportFilename("sales", { from: "2026-04-01", to: "2026-12-04" })).toBe("pharmacy-sales-2026-04-01_to_2026-12-04.csv");
  });
});
