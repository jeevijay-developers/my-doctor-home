// Pharmacy reports: typed wrappers over the get_pharmacy_* report functions, IST date ranges,
// the same range rules as the server, and CSV builders.
//
// Sales / top-item / payment figures are GST-INCLUSIVE (prices include GST); GST, HSN and margin
// reports use ex-GST taxable values. Returns are netted on the day they were made. Cost figures
// use each batch's CURRENT stored cost price.
import { supabase } from "@/integrations/supabase/client";
import { istDateString } from "@/lib/pharmacy/inventory";
import { csvCell } from "@/lib/pharmacy/inventoryList";

export const MAX_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;

// ---- ranges ---------------------------------------------------------------------------------

export interface DateRange { from: string; to: string }
export type RangePreset = "today" | "last7" | "last30" | "thisMonth" | "lastMonth" | "thisFy";

export const RANGE_PRESETS: { key: RangePreset; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "last7", label: "Last 7 days" },
  { key: "last30", label: "Last 30 days" },
  { key: "thisMonth", label: "This month" },
  { key: "lastMonth", label: "Last month" },
  { key: "thisFy", label: "This financial year" },
];

const dayNum = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + "T00:00:00Z") / DAY_MS);
const fromDayNum = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => fromDayNum(dayNum(iso) + n);
const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12

/** Start of the Indian financial year (1 April) that contains the given IST date. */
export function financialYearStart(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return `${m >= 4 ? y : y - 1}-04-01`;
}

/** The date range for a preset, computed in IST. `now` is injectable for tests. */
export function defaultRange(preset: RangePreset, now: Date = new Date()): DateRange {
  const today = istDateString(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  switch (preset) {
    case "today": return { from: today, to: today };
    case "last7": return { from: addDays(today, -6), to: today };
    case "last30": return { from: addDays(today, -29), to: today };
    case "thisMonth": return { from: `${y}-${pad(m)}-01`, to: today };
    case "lastMonth": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(lastDayOfMonth(py, pm))}` };
    }
    case "thisFy": return { from: financialYearStart(today), to: today };
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (s: string) => ISO.test(s) && fromDayNum(dayNum(s)) === s;

/** Mirrors the server: both dates real, from <= to, at most 366 days. Returns a message or null. */
export function validateRange(from: string, to: string): string | null {
  if (!from || !to) return "Choose both a start and an end date.";
  if (!isRealDate(from) || !isRealDate(to)) return "Enter valid dates.";
  if (from > to) return "The start date must be on or before the end date.";
  if (dayNum(to) - dayNum(from) + 1 > MAX_RANGE_DAYS) return "Choose a range of at most 366 days (about a year).";
  return null;
}

// ---- errors ---------------------------------------------------------------------------------

const ERRORS: Record<string, string> = {
  FORBIDDEN: "You do not have permission to see this report.",
  INVALID_DATE_RANGE: "That date range is not valid. The start must be on or before the end.",
  RANGE_TOO_WIDE: "Choose a range of at most 366 days (about a year).",
};
export function reportErrorMessage(err: unknown): string {
  const msg = (err as { message?: string } | null)?.message ?? "";
  for (const code of Object.keys(ERRORS)) if (msg.includes(code)) return ERRORS[code];
  return "Could not load the report. Please try again.";
}

// ---- row types ------------------------------------------------------------------------------

export type SalesGroup = "day" | "month";
export interface SalesRow { period: string; bills: number; gross_sales: number; returns_amount: number; net_sales: number; gst_collected: number; items_sold: number }
export interface GstRow { rate_percent: number; taxable_value: number; gst_amount: number; cgst_amount: number; sgst_amount: number; lines: number; returns_taxable_value: number; returns_gst_amount: number }
export interface HsnRow { hsn_code: string | null; rate_percent: number; quantity: number; taxable_value: number; gst_amount: number }
export type TopBy = "revenue" | "quantity";
export interface TopItemRow { item_id: string; name: string; strength: string | null; quantity: number; revenue: number }
export interface PaymentRow { payment_method: string; bills: number; gross_sales: number; returns_amount: number; net_sales: number }
export interface OverviewRow { today_sales: number; today_bills: number; last7_sales: number; last7_bills: number; month_sales: number; month_bills: number }
export interface MarginRow { item_id: string; name: string; quantity: number; revenue_ex_gst: number; cost: number; margin: number; margin_percent: number | null }
export interface MarginTotals { quantity: number; revenue_ex_gst: number; cost: number; margin: number; margin_percent: number | null }
export interface ExpiryLossRow { item_id: string; name: string; strength: string | null; batches: number; quantity: number; cost_lost: number }
export interface ExpiryLossTotals { items: number; batches: number; quantity: number; cost_lost: number }
export interface PurchaseRow { supplier_id: string | null; supplier_name: string | null; grns: number; items_received: number; quantity_received: number; value_at_cost: number }

// ---- fetchers -------------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

async function call(fn: string, args: Record<string, unknown>): Promise<Raw[]> {
  const rpc = supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: Raw[] | null; error: { message: string } | null }>;
  const { data, error } = await rpc.call(supabase, fn, args);
  if (error) throw new Error(reportErrorMessage(error));
  return data ?? [];
}
const rangeArgs = (doctorId: string, r: DateRange) => ({ _doctor_id: doctorId, _from: r.from, _to: r.to });

export async function fetchSalesReport(doctorId: string, r: DateRange, group: SalesGroup): Promise<SalesRow[]> {
  return (await call("get_pharmacy_sales_report", { ...rangeArgs(doctorId, r), _group: group })).map((x) => ({
    period: String(x.period).slice(0, 10), bills: num(x.bills), gross_sales: num(x.gross_sales), returns_amount: num(x.returns_amount),
    net_sales: num(x.net_sales), gst_collected: num(x.gst_collected), items_sold: num(x.items_sold),
  }));
}
export async function fetchGstSummary(doctorId: string, r: DateRange): Promise<GstRow[]> {
  return (await call("get_pharmacy_gst_summary", rangeArgs(doctorId, r))).map((x) => ({
    rate_percent: num(x.rate_percent), taxable_value: num(x.taxable_value), gst_amount: num(x.gst_amount), cgst_amount: num(x.cgst_amount),
    sgst_amount: num(x.sgst_amount), lines: num(x.lines), returns_taxable_value: num(x.returns_taxable_value), returns_gst_amount: num(x.returns_gst_amount),
  }));
}
export async function fetchHsnSummary(doctorId: string, r: DateRange): Promise<HsnRow[]> {
  return (await call("get_pharmacy_hsn_summary", rangeArgs(doctorId, r))).map((x) => ({
    hsn_code: str(x.hsn_code), rate_percent: num(x.rate_percent), quantity: num(x.quantity), taxable_value: num(x.taxable_value), gst_amount: num(x.gst_amount),
  }));
}
export async function fetchTopItems(doctorId: string, r: DateRange, by: TopBy, limit: number): Promise<TopItemRow[]> {
  return (await call("get_pharmacy_top_items", { ...rangeArgs(doctorId, r), _limit: limit, _by: by })).map((x) => ({
    item_id: String(x.item_id), name: String(x.name ?? ""), strength: str(x.strength), quantity: num(x.quantity), revenue: num(x.revenue),
  }));
}
export async function fetchSalesByPayment(doctorId: string, r: DateRange): Promise<PaymentRow[]> {
  return (await call("get_pharmacy_sales_by_payment", rangeArgs(doctorId, r))).map((x) => ({
    payment_method: String(x.payment_method ?? "unspecified"), bills: num(x.bills), gross_sales: num(x.gross_sales),
    returns_amount: num(x.returns_amount), net_sales: num(x.net_sales),
  }));
}
export async function fetchReportOverview(doctorId: string): Promise<OverviewRow | null> {
  const x = (await call("get_pharmacy_report_overview", { _doctor_id: doctorId }))[0];
  if (!x) return null;
  return { today_sales: num(x.today_sales), today_bills: num(x.today_bills), last7_sales: num(x.last7_sales), last7_bills: num(x.last7_bills), month_sales: num(x.month_sales), month_bills: num(x.month_bills) };
}
export async function fetchMarginReport(doctorId: string, r: DateRange): Promise<MarginRow[]> {
  return (await call("get_pharmacy_margin_report", rangeArgs(doctorId, r))).map((x) => ({
    item_id: String(x.item_id), name: String(x.name ?? ""), quantity: num(x.quantity), revenue_ex_gst: num(x.revenue_ex_gst),
    cost: num(x.cost), margin: num(x.margin), margin_percent: numOrNull(x.margin_percent),
  }));
}
export async function fetchMarginTotals(doctorId: string, r: DateRange): Promise<MarginTotals | null> {
  const x = (await call("get_pharmacy_margin_totals", rangeArgs(doctorId, r)))[0];
  return x ? { quantity: num(x.quantity), revenue_ex_gst: num(x.revenue_ex_gst), cost: num(x.cost), margin: num(x.margin), margin_percent: numOrNull(x.margin_percent) } : null;
}
export async function fetchExpiryLoss(doctorId: string, r: DateRange): Promise<ExpiryLossRow[]> {
  return (await call("get_pharmacy_expiry_loss", rangeArgs(doctorId, r))).map((x) => ({
    item_id: String(x.item_id), name: String(x.name ?? ""), strength: str(x.strength), batches: num(x.batches), quantity: num(x.quantity), cost_lost: num(x.cost_lost),
  }));
}
export async function fetchExpiryLossTotals(doctorId: string, r: DateRange): Promise<ExpiryLossTotals | null> {
  const x = (await call("get_pharmacy_expiry_loss_totals", rangeArgs(doctorId, r)))[0];
  return x ? { items: num(x.items), batches: num(x.batches), quantity: num(x.quantity), cost_lost: num(x.cost_lost) } : null;
}
export async function fetchPurchaseSummary(doctorId: string, r: DateRange): Promise<PurchaseRow[]> {
  return (await call("get_pharmacy_purchase_summary", rangeArgs(doctorId, r))).map((x) => ({
    supplier_id: str(x.supplier_id), supplier_name: str(x.supplier_name), grns: num(x.grns), items_received: num(x.items_received),
    quantity_received: num(x.quantity_received), value_at_cost: num(x.value_at_cost),
  }));
}

// ---- helpers --------------------------------------------------------------------------------

export const PAYMENT_LABELS: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", online: "Online", unspecified: "Not recorded" };
export const paymentLabel = (m: string) => PAYMENT_LABELS[m] ?? m;
export const itemLabel = (name: string, strength: string | null) => (strength ? `${name} ${strength}` : name);
export const hsnLabel = (h: string | null) => (h && h.trim() ? h : "No HSN");

const sum = <T,>(rows: T[], pick: (r: T) => number) => rows.reduce((a, r) => a + pick(r), 0);
/** Rounds to paise so summed floats do not show 0.1 + 0.2 noise. */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface SalesTotals { bills: number; gross_sales: number; returns_amount: number; net_sales: number; gst_collected: number; items_sold: number; average_bill: number }
export function salesTotals(rows: SalesRow[]): SalesTotals {
  const bills = sum(rows, (r) => r.bills);
  const net = round2(sum(rows, (r) => r.net_sales));
  return {
    bills, gross_sales: round2(sum(rows, (r) => r.gross_sales)), returns_amount: round2(sum(rows, (r) => r.returns_amount)),
    net_sales: net, gst_collected: round2(sum(rows, (r) => r.gst_collected)), items_sold: sum(rows, (r) => r.items_sold),
    average_bill: bills > 0 ? round2(net / bills) : 0,
  };
}
export function gstTotals(rows: GstRow[]) {
  return {
    taxable_value: round2(sum(rows, (r) => r.taxable_value)), gst_amount: round2(sum(rows, (r) => r.gst_amount)),
    cgst_amount: round2(sum(rows, (r) => r.cgst_amount)), sgst_amount: round2(sum(rows, (r) => r.sgst_amount)),
    lines: sum(rows, (r) => r.lines), returns_taxable_value: round2(sum(rows, (r) => r.returns_taxable_value)),
    returns_gst_amount: round2(sum(rows, (r) => r.returns_gst_amount)),
  };
}
export function hsnTotals(rows: HsnRow[]) {
  return { quantity: sum(rows, (r) => r.quantity), taxable_value: round2(sum(rows, (r) => r.taxable_value)), gst_amount: round2(sum(rows, (r) => r.gst_amount)) };
}
export function paymentTotals(rows: PaymentRow[]) {
  return { bills: sum(rows, (r) => r.bills), gross_sales: round2(sum(rows, (r) => r.gross_sales)), returns_amount: round2(sum(rows, (r) => r.returns_amount)), net_sales: round2(sum(rows, (r) => r.net_sales)) };
}
/** Share of the whole, 0-100 with one decimal; 0 when the whole is 0. */
export const sharePercent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

// ---- CSV ------------------------------------------------------------------------------------

const line = (cells: unknown[]) => cells.map(csvCell).join(",");
const money = (n: number | null | undefined) => (n === null || n === undefined ? "" : (Math.round(n * 100) / 100).toFixed(2));
const withHeader = (head: string[], body: string[]) => [line(head), ...body].join("\r\n");

export function salesToCsv(rows: SalesRow[], group: SalesGroup): string {
  const t = salesTotals(rows);
  return withHeader(
    [group === "month" ? "Month" : "Date", "Bills", "Gross sales (incl. GST)", "Returns", "Net sales (incl. GST)", "GST collected", "Items sold"],
    [
      ...rows.map((r) => line([r.period, r.bills, money(r.gross_sales), money(r.returns_amount), money(r.net_sales), money(r.gst_collected), r.items_sold])),
      line(["Total", t.bills, money(t.gross_sales), money(t.returns_amount), money(t.net_sales), money(t.gst_collected), t.items_sold]),
    ],
  );
}
export function gstToCsv(rows: GstRow[]): string {
  const t = gstTotals(rows);
  return withHeader(
    ["GST rate %", "Taxable value", "GST", "CGST (assumes intra-state)", "SGST (assumes intra-state)", "Lines", "Returns taxable value", "Returns GST"],
    [
      ...rows.map((r) => line([r.rate_percent, money(r.taxable_value), money(r.gst_amount), money(r.cgst_amount), money(r.sgst_amount), r.lines, money(r.returns_taxable_value), money(r.returns_gst_amount)])),
      line(["Total", money(t.taxable_value), money(t.gst_amount), money(t.cgst_amount), money(t.sgst_amount), t.lines, money(t.returns_taxable_value), money(t.returns_gst_amount)]),
    ],
  );
}
export function hsnToCsv(rows: HsnRow[]): string {
  const t = hsnTotals(rows);
  return withHeader(
    ["HSN code", "GST rate %", "Quantity", "Taxable value", "GST"],
    [...rows.map((r) => line([hsnLabel(r.hsn_code), r.rate_percent, r.quantity, money(r.taxable_value), money(r.gst_amount)])), line(["Total", "", t.quantity, money(t.taxable_value), money(t.gst_amount)])],
  );
}
export function topItemsToCsv(rows: TopItemRow[]): string {
  return withHeader(["Rank", "Item", "Quantity sold", "Revenue (incl. GST)"], rows.map((r, i) => line([i + 1, itemLabel(r.name, r.strength), r.quantity, money(r.revenue)])));
}
export function paymentsToCsv(rows: PaymentRow[]): string {
  const t = paymentTotals(rows);
  return withHeader(
    ["Payment mode", "Bills", "Gross sales (incl. GST)", "Returns", "Net sales (incl. GST)"],
    [...rows.map((r) => line([paymentLabel(r.payment_method), r.bills, money(r.gross_sales), money(r.returns_amount), money(r.net_sales)])), line(["Total", t.bills, money(t.gross_sales), money(t.returns_amount), money(t.net_sales)])],
  );
}
export function marginToCsv(rows: MarginRow[], totals: MarginTotals | null): string {
  const body = rows.map((r) => line([r.name, r.quantity, money(r.revenue_ex_gst), money(r.cost), money(r.margin), r.margin_percent === null ? "" : r.margin_percent.toFixed(1)]));
  if (totals) body.push(line(["Total", totals.quantity, money(totals.revenue_ex_gst), money(totals.cost), money(totals.margin), totals.margin_percent === null ? "" : totals.margin_percent.toFixed(1)]));
  return withHeader(["Item", "Quantity", "Revenue (ex-GST)", "Cost (current batch cost)", "Margin", "Margin %"], body);
}
export function expiryLossToCsv(rows: ExpiryLossRow[], totals: ExpiryLossTotals | null): string {
  const body = rows.map((r) => line([itemLabel(r.name, r.strength), r.batches, r.quantity, money(r.cost_lost)]));
  if (totals) body.push(line(["Total", totals.batches, totals.quantity, money(totals.cost_lost)]));
  return withHeader(["Item", "Batches", "Quantity", "Cost lost (current batch cost)"], body);
}
export function purchasesToCsv(rows: PurchaseRow[]): string {
  const t = { grns: sum(rows, (r) => r.grns), items: sum(rows, (r) => r.items_received), qty: sum(rows, (r) => r.quantity_received), value: round2(sum(rows, (r) => r.value_at_cost)) };
  return withHeader(
    ["Supplier", "Receipts (GRNs)", "Items received", "Quantity received", "Value at cost"],
    [...rows.map((r) => line([r.supplier_name ?? "No supplier", r.grns, r.items_received, r.quantity_received, money(r.value_at_cost)])), line(["Total", t.grns, t.items, t.qty, money(t.value)])],
  );
}

/** File name that carries the report and the range, e.g. sales-2026-04-01_to_2026-12-04.csv */
export const reportFilename = (report: string, r: DateRange) => `pharmacy-${report}-${r.from}_to_${r.to}.csv`;
