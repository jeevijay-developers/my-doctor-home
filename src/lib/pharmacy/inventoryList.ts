// Data layer + pure helpers for the Pharmacy Inventory page.
//
// Reads go through pharmacy_stock_v / pharmacy_batches_v and get_inventory_summary (migration
// 20261203190000): stock is aggregated per item in the database, so search, filter, sort and paging
// stay correct for a pharmacy with thousands of items (the old page downloaded every row and was
// cut off at PostgREST's 1000-row limit). Writes reuse adjust_stock and the new
// write_off_expired_stock.
import { supabase } from "@/integrations/supabase/client";
import { sanitizeSearch } from "@/lib/pharmacy/catalogList";
import type { ExpiryStatus } from "@/lib/pharmacy/inventory";

export const INVENTORY_PAGE_SIZE = 50;
/** Most rows one CSV export carries. */
export const EXPORT_CAP = 5000;
/** Matches the cap inside write_off_expired_stock. */
export const WRITE_OFF_LIMIT = 500;

export interface StockRow {
  doctor_id: string;
  item_id: string;
  name: string;
  strength: string | null;
  form: string | null;
  is_active: boolean;
  reorder_level: number;
  reorder_qty: number;
  max_stock_level: number | null;
  barcode: string | null;
  /** Computed by the database; 0 unless the item is low on stock. */
  suggested_order_qty: number;
  sellable_qty: number;
  expired_qty: number;
  batch_count: number;
  has_batches: boolean;
  nearest_expiry: string | null;
  expiring_30_qty: number;
  expiring_90_qty: number;
  value_mrp: number;
  value_cost: number;
  expired_value_cost: number;
  is_low_stock: boolean;
  is_out_of_stock: boolean;
}

export interface BatchRow {
  id: string;
  doctor_id: string;
  item_id: string;
  item_name: string;
  strength: string | null;
  form: string | null;
  item_is_active: boolean;
  batch_number: string;
  expiry_date: string;
  mrp: number;
  stock_qty: number;
  shelf_location: string | null;
  created_at: string;
  days_to_expiry: number;
  expiry_status: ExpiryStatus;
}

const STOCK_COLUMNS =
  "doctor_id, item_id, name, strength, form, is_active, reorder_level, reorder_qty, max_stock_level, barcode, " +
  "suggested_order_qty, sellable_qty, expired_qty, batch_count, has_batches, nearest_expiry, expiring_30_qty, " +
  "expiring_90_qty, value_mrp, value_cost, expired_value_cost, is_low_stock, is_out_of_stock";
const BATCH_COLUMNS =
  "id, doctor_id, item_id, item_name, strength, form, item_is_active, batch_number, expiry_date, mrp, stock_qty, " +
  "shelf_location, created_at, days_to_expiry, expiry_status";

export type StockFilter = "onhand" | "all" | "low" | "out" | "expiring" | "expired";
export type StockSort = "name" | "stock_asc" | "expiry";

export interface StockFilters {
  search: string;
  filter: StockFilter;
  sort: StockSort;
}
export const DEFAULT_STOCK_FILTERS: StockFilters = { search: "", filter: "onhand", sort: "name" };

export type BatchStatusFilter = "all" | "expiring" | "critical" | "expired";
export interface BatchFilters {
  search: string;
  status: BatchStatusFilter;
  /** Batches with zero stock are history, not shelf stock: hidden unless asked for. */
  showEmpty: boolean;
  /** Narrow to one item (set from the Stock tab). */
  itemId: string | null;
}
export const DEFAULT_BATCH_FILTERS: BatchFilters = { search: "", status: "all", showEmpty: false, itemId: null };

export interface InventorySummary {
  stockedItems: number;
  lowStockItems: number;
  outOfStockItems: number;
  expiring30Batches: number;
  expiring30Qty: number;
  expiring90Batches: number;
  expiredBatches: number;
  expiredQty: number;
  expiredValueCost: number;
  valueMrp: number;
  valueCost: number;
}

/** The slice of the PostgREST filter builder these helpers use, so one function serves every query. */
interface Filterable {
  or(filters: string): Filterable;
  eq(column: string, value: string | boolean): Filterable;
  gt(column: string, value: number): Filterable;
  in(column: string, values: string[]): Filterable;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): Filterable;
}

const num = (v: unknown) => Number(v ?? 0);

// ---- reads ----------------------------------------------------------------------------------

export function applyStockFilters<Q>(query: Q, f: StockFilters): Q {
  let q = query as unknown as Filterable;
  const term = sanitizeSearch(f.search);
  if (term) q = q.or(`name.ilike.%${term}%,barcode.ilike.%${term}%`);
  switch (f.filter) {
    case "onhand": q = q.or("sellable_qty.gt.0,expired_qty.gt.0"); break;
    case "low": q = q.eq("is_low_stock", true); break;
    case "out": q = q.eq("is_out_of_stock", true); break;
    case "expiring": q = q.gt("expiring_90_qty", 0); break;
    case "expired": q = q.gt("expired_qty", 0); break;
    default: break;
  }
  return q as unknown as Q;
}

function orderStock<Q>(query: Q, sort: StockSort): Q {
  const q = query as unknown as Filterable;
  const ordered =
    sort === "stock_asc"
      ? q.order("sellable_qty", { ascending: true }).order("name", { ascending: true })
      : sort === "expiry"
        ? q.order("nearest_expiry", { ascending: true, nullsFirst: false }).order("name", { ascending: true })
        : q.order("name", { ascending: true });
  return ordered.order("item_id", { ascending: true }) as unknown as Q; // stable page boundaries
}

const toStockRow = (r: Record<string, unknown>): StockRow => ({
  ...(r as unknown as StockRow),
  reorder_level: num(r.reorder_level),
  reorder_qty: num(r.reorder_qty),
  max_stock_level: r.max_stock_level === null || r.max_stock_level === undefined ? null : num(r.max_stock_level),
  suggested_order_qty: num(r.suggested_order_qty),
  sellable_qty: num(r.sellable_qty),
  expired_qty: num(r.expired_qty),
  batch_count: num(r.batch_count),
  expiring_30_qty: num(r.expiring_30_qty),
  expiring_90_qty: num(r.expiring_90_qty),
  value_mrp: num(r.value_mrp),
  value_cost: num(r.value_cost),
  expired_value_cost: num(r.expired_value_cost),
});

export async function fetchStockPage(
  doctorId: string,
  filters: StockFilters,
  page: number,
  pageSize: number = INVENTORY_PAGE_SIZE,
): Promise<{ rows: StockRow[]; total: number }> {
  const from = Math.max(0, page) * pageSize;
  const base = supabase.from("pharmacy_stock_v").select(STOCK_COLUMNS, { count: "exact" }).eq("doctor_id", doctorId);
  const { data, error, count } = await orderStock(applyStockFilters(base, filters), filters.sort).range(from, from + pageSize - 1);
  if (error) throw new Error(error.message);
  return { rows: ((data ?? []) as unknown as Record<string, unknown>[]).map(toStockRow), total: count ?? 0 };
}

/** Most low-stock items one purchase-order prefill carries. */
export const REORDER_PREFILL_CAP = 500;

/** Every low-stock item (not just a page), lowest stock first, for the Reorder tab's purchase-order button. */
export async function fetchLowStockForReorder(doctorId: string, cap: number = REORDER_PREFILL_CAP): Promise<StockRow[]> {
  const base = supabase.from("pharmacy_stock_v").select(STOCK_COLUMNS).eq("doctor_id", doctorId);
  const { data, error } = await orderStock(applyStockFilters(base, { search: "", filter: "low", sort: "stock_asc" }), "stock_asc").limit(cap);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(toStockRow);
}

/** What the Reorder tab hands to the purchase-order page through `location.state.prefill`. */
export interface PurchaseOrderPrefill {
  source: "reorder";
  lines: { itemId: string; qty: number }[];
}

/** Lines for the rows that have something to order (suggested quantity above zero). */
export function reorderPrefill(rows: Pick<StockRow, "item_id" | "suggested_order_qty">[]): PurchaseOrderPrefill {
  return {
    source: "reorder",
    lines: rows.filter((r) => r.suggested_order_qty > 0).map((r) => ({ itemId: r.item_id, qty: r.suggested_order_qty })),
  };
}

export async function fetchStockForExport(doctorId: string, filters: StockFilters): Promise<StockRow[]> {
  const base = supabase.from("pharmacy_stock_v").select(STOCK_COLUMNS).eq("doctor_id", doctorId);
  const { data, error } = await orderStock(applyStockFilters(base, filters), filters.sort).limit(EXPORT_CAP);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(toStockRow);
}

export function applyBatchFilters<Q>(query: Q, f: BatchFilters): Q {
  let q = query as unknown as Filterable;
  const term = sanitizeSearch(f.search);
  if (term) q = q.or(`item_name.ilike.%${term}%,batch_number.ilike.%${term}%`);
  if (f.itemId) q = q.eq("item_id", f.itemId);
  if (!f.showEmpty) q = q.gt("stock_qty", 0);
  if (f.status === "expired") q = q.eq("expiry_status", "expired");
  else if (f.status === "critical") q = q.eq("expiry_status", "critical");
  else if (f.status === "expiring") q = q.in("expiry_status", ["critical", "warning"]);
  return q as unknown as Q;
}

const toBatchRow = (r: Record<string, unknown>): BatchRow => ({
  ...(r as unknown as BatchRow),
  mrp: num(r.mrp),
  stock_qty: num(r.stock_qty),
  days_to_expiry: num(r.days_to_expiry),
});

/** First-expiry-first-out order: the batch to sell next is the one nearest its expiry date. */
function orderBatches<Q>(query: Q): Q {
  return (query as unknown as Filterable)
    .order("expiry_date", { ascending: true })
    .order("id", { ascending: true }) as unknown as Q;
}

export async function fetchBatchPage(
  doctorId: string,
  filters: BatchFilters,
  page: number,
  pageSize: number = INVENTORY_PAGE_SIZE,
): Promise<{ rows: BatchRow[]; total: number }> {
  const from = Math.max(0, page) * pageSize;
  const base = supabase.from("pharmacy_batches_v").select(BATCH_COLUMNS, { count: "exact" }).eq("doctor_id", doctorId);
  const { data, error, count } = await orderBatches(applyBatchFilters(base, filters)).range(from, from + pageSize - 1);
  if (error) throw new Error(error.message);
  return { rows: ((data ?? []) as unknown as Record<string, unknown>[]).map(toBatchRow), total: count ?? 0 };
}

export async function fetchBatchesForExport(doctorId: string, filters: BatchFilters): Promise<BatchRow[]> {
  const base = supabase.from("pharmacy_batches_v").select(BATCH_COLUMNS).eq("doctor_id", doctorId);
  const { data, error } = await orderBatches(applyBatchFilters(base, filters)).limit(EXPORT_CAP);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(toBatchRow);
}

export async function fetchInventorySummary(doctorId: string): Promise<InventorySummary> {
  const { data, error } = await supabase.rpc("get_inventory_summary", { _doctor_id: doctorId });
  if (error) throw new Error(error.message);
  const r = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  return {
    stockedItems: num(r?.stocked_items),
    lowStockItems: num(r?.low_stock_items),
    outOfStockItems: num(r?.out_of_stock_items),
    expiring30Batches: num(r?.expiring_30_batches),
    expiring30Qty: num(r?.expiring_30_qty),
    expiring90Batches: num(r?.expiring_90_batches),
    expiredBatches: num(r?.expired_batches),
    expiredQty: num(r?.expired_qty),
    expiredValueCost: num(r?.expired_value_cost),
    valueMrp: num(r?.value_mrp),
    valueCost: num(r?.value_cost),
  };
}

/** Ids of expired batches that still hold stock, capped at what one write-off may carry. */
export async function fetchExpiredBatchIds(doctorId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("pharmacy_batches_v")
    .select("id")
    .eq("doctor_id", doctorId)
    .eq("expiry_status", "expired")
    .gt("stock_qty", 0)
    .order("expiry_date", { ascending: true })
    .limit(WRITE_OFF_LIMIT);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => (r as { id: string }).id);
}

// ---- writes ---------------------------------------------------------------------------------

/** Returns how many batches actually had stock taken off. */
export async function writeOffExpired(batchIds: string[], reason?: string): Promise<number> {
  const args: { _batch_ids: string[]; _reason?: string } = { _batch_ids: batchIds };
  if (reason && reason.trim()) args._reason = reason.trim();
  const { data, error } = await supabase.rpc("write_off_expired_stock", args);
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

// ---- adjustment helpers ---------------------------------------------------------------------

export const ADJUST_REASONS = [
  "Stock count correction",
  "Damaged or broken",
  "Lost or missing",
  "Returned to supplier",
  "Opening stock correction",
  "Other",
] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];

/** Preset plus optional note, kept under the 200 characters adjust_stock accepts. "Other" needs a note. */
export function buildAdjustReason(preset: AdjustReason, note: string): { ok: boolean; reason: string; error?: string } {
  const n = note.trim();
  if (preset === "Other" && n.length < 3) return { ok: false, reason: "", error: "Describe the reason (at least 3 characters)." };
  const reason = n ? `${preset}: ${n}` : preset;
  if (reason.length > 200) return { ok: false, reason: "", error: "The reason must be 200 characters or fewer." };
  return { ok: true, reason };
}

/** Change needed to make the shelf match a physical count. */
export function deltaFromCount(current: number, counted: number): number {
  return Math.round((counted - current) * 1000) / 1000;
}

const MOVEMENT_LABELS: Record<string, string> = {
  grn_receipt: "Received from supplier",
  sale: "Sold",
  return_in: "Customer return",
  return_out: "Returned to supplier",
  adjustment: "Manual adjustment",
  expiry_writeoff: "Expired stock written off",
};
export const movementLabel = (type: string) => MOVEMENT_LABELS[type] ?? type.replace(/_/g, " ");

// ---- reorder helpers ------------------------------------------------------------------------

/** How many units are missing to get back to the reorder level. */
export const shortfall = (r: Pick<StockRow, "reorder_level" | "sellable_qty">) => Math.max(0, r.reorder_level - r.sellable_qty);

// ---- CSV export -----------------------------------------------------------------------------

/** Quotes a cell and defuses spreadsheet formulas (cells starting with = + - @ would otherwise run). */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csvLine = (cells: unknown[]) => cells.map(csvCell).join(",");

const displayName = (name: string, strength: string | null) => (strength ? `${name} ${strength}` : name);

export function stockToCsv(rows: StockRow[], includeCost: boolean): string {
  const head = ["Item", "Sellable stock", "Expired stock", "Batches", "Nearest expiry", "Reorder level", "Max level", "Barcode", "Status", "Stock value (MRP)"];
  if (includeCost) head.push("Stock value (cost)");
  const lines = [csvLine(head)];
  for (const r of rows) {
    const status = r.is_out_of_stock ? "Out of stock" : r.is_low_stock ? "Low stock" : r.is_active ? "OK" : "Inactive";
    const cells: unknown[] = [displayName(r.name, r.strength), r.sellable_qty, r.expired_qty, r.batch_count, r.nearest_expiry ?? "", r.reorder_level, r.max_stock_level ?? "", r.barcode ?? "", status, r.value_mrp];
    if (includeCost) cells.push(r.value_cost);
    lines.push(csvLine(cells));
  }
  return lines.join("\r\n");
}

export function reorderToCsv(rows: StockRow[]): string {
  const lines = [csvLine(["Item", "Current stock", "Reorder level", "Max level", "Shortfall", "Suggested order qty", "Barcode", "Expiring within 90 days"])];
  for (const r of rows) lines.push(csvLine([displayName(r.name, r.strength), r.sellable_qty, r.reorder_level, r.max_stock_level ?? "", shortfall(r), r.suggested_order_qty, r.barcode ?? "", r.expiring_90_qty]));
  return lines.join("\r\n");
}

export function batchesToCsv(rows: BatchRow[]): string {
  const lines = [csvLine(["Item", "Batch", "Expiry", "Days to expiry", "Status", "Qty", "MRP", "Shelf"])];
  for (const r of rows) lines.push(csvLine([displayName(r.item_name, r.strength), r.batch_number, r.expiry_date, r.days_to_expiry, r.expiry_status, r.stock_qty, r.mrp, r.shelf_location ?? ""]));
  return lines.join("\r\n");
}

/** Saves text as a file in the browser (BOM so Excel reads UTF-8 names correctly). */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---- error text -----------------------------------------------------------------------------

const ERRORS: Record<string, string> = {
  NOT_EXPIRED: "Only expired batches can be written off.",
  BATCH_NOT_FOUND: "A batch was not found. Refresh and try again.",
  FORBIDDEN: "You do not have permission to change stock.",
  PAYLOAD_INVALID: "That request was not valid. Refresh and try again.",
};
export function writeOffErrorMessage(err: unknown): string {
  const msg = (err as { message?: string } | null)?.message ?? "";
  for (const code of Object.keys(ERRORS)) if (msg.includes(code)) return ERRORS[code];
  return "Something went wrong. Please try again.";
}
