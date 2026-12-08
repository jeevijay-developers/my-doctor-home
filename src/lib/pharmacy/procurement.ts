// Typed wrappers for the Suppliers / Purchase orders / Receipts / Drug recall RPCs
// (migration 20261204150000_pharmacy_procurement_recall.sql).
import { supabase } from "@/integrations/supabase/client";

const num = (v: unknown) => Number(v ?? 0);
const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };

// ---------------------------------------------------------------- suppliers
export interface SupplierRow {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  is_active: boolean;
  drug_licence_no: string | null;
  credit_days: number | null;
  notes: string | null;
  po_count: number;
  open_po_count: number;
  last_order_date: string | null;
  last_received_date: string | null;
  received_value: number;
}
export interface SupplierDetail extends Omit<SupplierRow, "po_count" | "open_po_count" | "last_order_date" | "last_received_date" | "received_value"> {
  recent_pos: { id: string; po_number: string; status: PoStatus; order_date: string; value: number }[];
  recent_grns: { id: string; grn_number: string; received_date: string; supplier_invoice_number: string | null; value: number }[];
  item_prices: {
    item_id: string; name: string; strength: string | null; last_unit_cost: number; last_mrp: number;
    last_date: string; previous_unit_cost: number | null;
  }[];
}

export async function fetchSuppliersOverview(doctorId: string, search: string, status: "" | "active" | "inactive"): Promise<SupplierRow[]> {
  const { data, error } = await supabase.rpc("get_pharmacy_suppliers_overview", {
    _doctor_id: doctorId, _search: search.trim() || undefined, _status: status || undefined,
  });
  fail(error);
  return ((data as unknown as SupplierRow[]) ?? []).map((s) => ({
    ...s, po_count: num(s.po_count), open_po_count: num(s.open_po_count), received_value: num(s.received_value),
    credit_days: s.credit_days === null ? null : num(s.credit_days),
  }));
}

export async function fetchSupplierDetail(supplierId: string): Promise<SupplierDetail> {
  const { data, error } = await supabase.rpc("get_pharmacy_supplier_detail", { _supplier_id: supplierId });
  fail(error);
  const d = data as unknown as SupplierDetail;
  return {
    ...d,
    credit_days: d.credit_days === null ? null : num(d.credit_days),
    recent_pos: (d.recent_pos ?? []).map((p) => ({ ...p, value: num(p.value) })),
    recent_grns: (d.recent_grns ?? []).map((g) => ({ ...g, value: num(g.value) })),
    item_prices: (d.item_prices ?? []).map((p) => ({
      ...p, last_unit_cost: num(p.last_unit_cost), last_mrp: num(p.last_mrp),
      previous_unit_cost: p.previous_unit_cost === null ? null : num(p.previous_unit_cost),
    })),
  };
}

/** PostgREST matches a function by the argument NAMES it receives, and JSON drops `undefined`, so an optional
 *  value must go as an explicit null or the call matches no function. (The typed args say non-null.) */
const nul = <T,>(v: T | null | undefined): T => (v ?? null) as unknown as T;

export async function setSupplierTerms(supplierId: string, licence: string, creditDays: number | null, notes: string): Promise<void> {
  const { error } = await supabase.rpc("set_pharmacy_supplier_terms", {
    _supplier_id: supplierId, _drug_licence_no: licence, _credit_days: nul(creditDays), _notes: notes,
  });
  fail(error);
}

// ---------------------------------------------------------------- purchase orders
export type PoStatus = "draft" | "sent" | "partially_received" | "received" | "cancelled" | "closed_short";
export type PoFilter = "" | "open" | "draft" | "sent" | "partially_received" | "received" | "cancelled" | "overdue";
export interface PoListRow {
  id: string; po_number: string; status: PoStatus; order_date: string; expected_date: string | null;
  supplier_id: string; supplier_name: string; is_overdue: boolean; line_count: number;
  ordered_value: number; ordered_qty: number; received_qty: number;
}
export interface PoPage {
  total: number;
  counts: Record<"all" | "open" | "draft" | "sent" | "partially_received" | "received" | "cancelled" | "overdue", number>;
  open_value: number;
  rows: PoListRow[];
}
export interface PoFilters { search: string; status: PoFilter; supplierId: string; from: string; to: string }
export interface PoDetailLine {
  line_id: string; item_id: string; name: string; strength: string | null; form: string | null;
  ordered_qty: number; received_qty: number; remaining_qty: number; unit_cost: number; line_value: number;
}
export interface PoDetail {
  id: string; po_number: string; status: PoStatus; order_date: string; expected_date: string | null;
  closed_reason: string | null; supplier_id: string;
  supplier: { name: string; phone: string | null; email: string | null; gstin: string | null; address: string | null; contact_person: string | null };
  lines: PoDetailLine[];
  receipts: { id: string; grn_number: string; received_date: string; supplier_invoice_number: string | null; supplier_invoice_date: string | null; value: number }[];
}
export const PO_PAGE_SIZE = 25;

export async function fetchPoPage(doctorId: string, f: PoFilters, page: number): Promise<PoPage> {
  const { data, error } = await supabase.rpc("get_pharmacy_pos_page", {
    _doctor_id: doctorId, _search: f.search.trim() || undefined, _status: f.status || undefined,
    _supplier_id: f.supplierId || undefined, _from: f.from || undefined, _to: f.to || undefined,
    _limit: PO_PAGE_SIZE, _offset: page * PO_PAGE_SIZE,
  });
  fail(error);
  const p = data as unknown as PoPage;
  const counts = Object.fromEntries(Object.entries(p.counts ?? {}).map(([k, v]) => [k, num(v)])) as PoPage["counts"];
  return {
    total: num(p.total), counts, open_value: num(p.open_value),
    rows: (p.rows ?? []).map((r) => ({
      ...r, line_count: num(r.line_count), ordered_value: num(r.ordered_value), ordered_qty: num(r.ordered_qty), received_qty: num(r.received_qty),
    })),
  };
}

export async function fetchPoDetail(poId: string): Promise<PoDetail> {
  const { data, error } = await supabase.rpc("get_pharmacy_po_detail", { _po_id: poId });
  fail(error);
  const d = data as unknown as PoDetail;
  return {
    ...d,
    lines: (d.lines ?? []).map((l) => ({
      ...l, ordered_qty: num(l.ordered_qty), received_qty: num(l.received_qty), remaining_qty: num(l.remaining_qty),
      unit_cost: num(l.unit_cost), line_value: num(l.line_value),
    })),
    receipts: (d.receipts ?? []).map((g) => ({ ...g, value: num(g.value) })),
  };
}

export interface PoLineInput { itemId: string; qty: number; unitCost: number }
const poLines = (lines: PoLineInput[]) => lines.map((l) => ({ item_id: l.itemId, ordered_qty: l.qty, unit_cost: l.unitCost }));

export async function createPurchaseOrder(supplierId: string, lines: PoLineInput[], expectedDate: string | null): Promise<string> {
  const { data, error } = await supabase.rpc("create_purchase_order", {
    _supplier_id: supplierId, _lines: poLines(lines), _expected_date: expectedDate ?? undefined,
  });
  fail(error);
  return data as string;
}
export async function replaceDraftPo(poId: string, lines: PoLineInput[], expectedDate: string | null): Promise<void> {
  const { error } = await supabase.rpc("replace_draft_po", { _po_id: poId, _expected_date: nul(expectedDate), _lines: poLines(lines) });
  fail(error);
}
export async function setPoStatus(poId: string, status: "sent" | "cancelled"): Promise<void> {
  const { error } = await supabase.rpc("update_po_status", { _po_id: poId, _status: status });
  fail(error);
}
export async function closePoShort(poId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("close_po_short", { _po_id: poId, _reason: reason });
  fail(error);
}

// ---------------------------------------------------------------- receipts (GRN)
export interface ReceiveLineInput {
  poLineId: string | null; itemId: string; qty: number; unitCost: number; mrp: number;
  batchNumber: string; expiryDate: string; manufacturingDate: string | null;
  shelfLocation: string | null;
}
export async function receiveStock(
  poId: string | null, supplierId: string, lines: ReceiveLineInput[], invoiceNumber: string, invoiceDate: string | null,
): Promise<string> {
  const { data, error } = await supabase.rpc("receive_grn_with_invoice", {
    _po_id: nul(poId), _supplier_id: supplierId,
    _lines: lines.map((l) => ({
      po_line_id: l.poLineId ?? "", item_id: l.itemId, received_qty: l.qty, unit_cost: l.unitCost, mrp: l.mrp,
      batch_number: l.batchNumber, expiry_date: l.expiryDate, manufacturing_date: l.manufacturingDate ?? "",
      ...(l.shelfLocation?.trim() ? { shelf_location: l.shelfLocation.trim() } : {}),
    })),
    _invoice_number: invoiceNumber, _invoice_date: nul(invoiceDate),
  });
  fail(error);
  return data as string;
}

export interface GrnListRow {
  id: string; grn_number: string; received_date: string; supplier_id: string; supplier_name: string;
  po_number: string | null; supplier_invoice_number: string | null; supplier_invoice_date: string | null;
  line_count: number; value: number;
}
export interface GrnPage { total: number; sum_value: number; rows: GrnListRow[] }
export const GRN_PAGE_SIZE = 25;
export async function fetchGrnPage(doctorId: string, search: string, from: string, to: string, page: number): Promise<GrnPage> {
  const { data, error } = await supabase.rpc("get_pharmacy_grns_page", {
    _doctor_id: doctorId, _search: search.trim() || undefined, _from: from || undefined, _to: to || undefined,
    _limit: GRN_PAGE_SIZE, _offset: page * GRN_PAGE_SIZE,
  });
  fail(error);
  const p = data as unknown as GrnPage;
  return { total: num(p.total), sum_value: num(p.sum_value), rows: (p.rows ?? []).map((r) => ({ ...r, line_count: num(r.line_count), value: num(r.value) })) };
}

// ---------------------------------------------------------------- drug recall
export type RecallReason = "not_of_standard_quality" | "spurious" | "manufacturer_recall" | "supplier_notice" | "storage_damage" | "other";
export const RECALL_REASONS: { code: RecallReason; label: string }[] = [
  { code: "not_of_standard_quality", label: "Not of standard quality (NSQ)" },
  { code: "spurious", label: "Spurious or counterfeit" },
  { code: "manufacturer_recall", label: "Manufacturer recall" },
  { code: "supplier_notice", label: "Supplier notice" },
  { code: "storage_damage", label: "Storage or transit damage" },
  { code: "other", label: "Other (note required)" },
];
export const recallReasonLabel = (c: string) => RECALL_REASONS.find((r) => r.code === c)?.label ?? c;

export interface RecallContext {
  batch_id: string; item_name: string; strength: string | null; batch_number: string; expiry_date: string;
  stock_qty: number; sold_qty: number;
  suppliers: { name: string; phone: string | null; received_date: string }[];
  previous_recalls: { id: string; created_at: string; reason_code: RecallReason }[];
}
export async function fetchRecallContext(batchId: string): Promise<RecallContext> {
  const { data, error } = await supabase.rpc("get_batch_recall_context", { _batch_id: batchId });
  fail(error);
  const c = data as unknown as RecallContext;
  return { ...c, stock_qty: num(c.stock_qty), sold_qty: num(c.sold_qty), suppliers: c.suppliers ?? [], previous_recalls: c.previous_recalls ?? [] };
}

export interface RecallResult { recall_id: string; patients_notified: number; stock_zeroed: number; anonymous_sales: number; unreachable_sales: number; supplier_name: string | null }
export async function startBatchRecall(batchId: string, reason: RecallReason, note: string): Promise<RecallResult> {
  const { data, error } = await supabase.rpc("start_batch_recall", { _batch_id: batchId, _reason_code: reason, _note: note.trim() || undefined });
  fail(error);
  const r = data as unknown as RecallResult;
  return { ...r, patients_notified: num(r.patients_notified), stock_zeroed: num(r.stock_zeroed), anonymous_sales: num(r.anonymous_sales), unreachable_sales: num(r.unreachable_sales) };
}

export interface RecallHistoryRow {
  id: string; created_at: string; item_name: string; strength: string | null; batch_number: string; expiry_date: string | null;
  supplier_name: string | null; reason_code: RecallReason; note: string | null; stock_zeroed: number; sales_count: number;
  patients_notified: number; anonymous_sales: number; unreachable_sales: number;
  delivery: { sent: number; waiting: number; failed: number };
}
export interface RecallHistoryPage { total: number; rows: RecallHistoryRow[] }
export const RECALL_PAGE_SIZE = 25;
export async function fetchRecallHistory(doctorId: string, page: number): Promise<RecallHistoryPage> {
  const { data, error } = await supabase.rpc("get_pharmacy_recalls_page", { _doctor_id: doctorId, _limit: RECALL_PAGE_SIZE, _offset: page * RECALL_PAGE_SIZE });
  fail(error);
  const p = data as unknown as RecallHistoryPage;
  return {
    total: num(p.total),
    rows: (p.rows ?? []).map((r) => ({
      ...r, stock_zeroed: num(r.stock_zeroed), sales_count: num(r.sales_count), patients_notified: num(r.patients_notified),
      anonymous_sales: num(r.anonymous_sales), unreachable_sales: num(r.unreachable_sales),
      delivery: { sent: num(r.delivery?.sent), waiting: num(r.delivery?.waiting), failed: num(r.delivery?.failed) },
    })),
  };
}

// ---------------------------------------------------------------- shared text
export const PO_STATUS_LABEL: Record<PoStatus, string> = {
  draft: "Draft", sent: "Sent", partially_received: "Part received", received: "Received", cancelled: "Cancelled", closed_short: "Closed short",
};

const MESSAGES: Record<string, string> = {
  NOT_AUTHORIZED: "You do not have permission for this.",
  FORBIDDEN: "You do not have permission for this.",
  FEATURE_NOT_AVAILABLE: "Pharmacy is not available on your plan.",
  SUPPLIER_NOT_FOUND: "That supplier was not found.",
  CREDIT_DAYS_INVALID: "Credit days must be between 0 and 365.",
  PO_NOT_FOUND: "That purchase order was not found.",
  PO_NOT_DRAFT: "Only a draft order can be edited.",
  PO_CLOSED: "This order was closed short and cannot receive more stock.",
  PO_NOT_SENT: "Mark this order as sent before receiving stock against it.",
  PO_CANCELLED: "This order is cancelled.",
  PO_ALREADY_FULLY_RECEIVED: "This order is already fully received.",
  INVALID_TRANSITION: "That change is not allowed for this order's status.",
  REASON_REQUIRED: "Enter a reason.",
  LINES_REQUIRED: "Add at least one medicine.",
  TOO_MANY_LINES: "Too many lines (the limit is 200).",
  EXPECTED_DATE_IN_PAST: "The expected date cannot be in the past.",
  INVALID_QTY: "Each quantity must be above zero.",
  INVALID_COST: "Each cost must be zero or more.",
  INVALID_MRP: "Each MRP must be above zero.",
  INVALID_INPUT: "Check the batch numbers, dates and numbers on every line.",
  DUPLICATE_INVOICE: "This supplier invoice number was already received. Check for a duplicate entry.",
  INVOICE_DATE_IN_FUTURE: "The invoice date cannot be in the future.",
  BATCH_EXPIRY_MISMATCH: "That batch number already exists with a different expiry date.",
  MANUFACTURING_AFTER_EXPIRY: "The manufacturing date is after the expiry date.",
  BATCH_NOT_FOUND: "That batch was not found.",
  REASON_INVALID: "Choose a reason for the recall.",
  NOTE_REQUIRED: "Add a note when the reason is Other.",
  INVALID_DATE_RANGE: "The start date is after the end date.",
  INVALID_STATUS: "That status filter is not valid.",
  DUPLICATE_SUPPLIER: "A supplier with this name already exists.",
  GSTIN_INVALID: "The GSTIN is not valid (15 characters).",
  PHONE_INVALID: "The phone number is not valid.",
  EMAIL_INVALID: "The email address is not valid.",
  NAME_REQUIRED: "Enter a supplier name.",
  SHELF_TOO_LONG: "A shelf / rack location can be at most 40 characters.",
};

/** Plain-language text for an error thrown by the wrappers above. */
export function procurementIssue(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const code = Object.keys(MESSAGES).find((c) => msg.includes(c));
  return code ? MESSAGES[code] : msg || "Something went wrong. Please try again.";
}
