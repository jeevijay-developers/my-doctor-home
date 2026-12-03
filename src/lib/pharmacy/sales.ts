// Typed wrappers for the Sales page RPCs (migration 20261204140000_pharmacy_sales_page.sql).
import { supabase } from "@/integrations/supabase/client";
import type { PaymentMethod } from "@/lib/pharmacy/dispensing";

export interface PreviewBatch { batch_number: string; expiry_date: string; qty: number; mrp: number }
export interface PreviewLine {
  item_id: string | null;
  name: string | null;
  strength: string | null;
  form: string | null;
  schedule_class: string | null;
  pack_size: number | null;
  qty: number | null;
  gst_rate: number | null;
  amount: number;
  gst_amount: number;
  /** Price of ONE unit (a tablet, a ml, ...) averaged across the batches used. */
  unit_price: number | null;
  sellable_qty: number;
  nearest_expiry: string | null;
  batches: PreviewBatch[];
  ok: boolean;
  error: string | null;
}
export interface SalePreview { lines: PreviewLine[]; total: number; gst_total: number; all_ok: boolean }

export type SaleStatus = "paid" | "unpaid" | "refunded";
export interface SaleListRow {
  id: string;
  created_at: string;
  sale_type: "otc" | "prescription";
  total_amount: number;
  gst_amount: number;
  payment_status: SaleStatus;
  payment_method: PaymentMethod | null;
  patient_name: string | null;
  label_number: number | null;
  invoice_number: string | null;
  line_count: number;
  items: string | null;
  has_returns: boolean;
}
export interface SalesPage {
  total: number;
  sum_total: number;
  sum_gst: number;
  unpaid_count: number;
  unpaid_amount: number;
  rows: SaleListRow[];
}
export interface SaleFilters { search: string; status: "" | SaleStatus; from: string; to: string }

export interface SaleDetailLine {
  line_id: string;
  item_id: string;
  name: string;
  strength: string | null;
  form: string | null;
  batch_number: string;
  expiry_date: string;
  qty: number;
  unit_price: number;
  gst_rate: number;
  line_total: number;
  returned_qty: number;
  returnable_qty: number;
}
export interface SaleDetail {
  id: string;
  created_at: string;
  sale_type: "otc" | "prescription";
  total_amount: number;
  gst_amount: number;
  payment_status: SaleStatus;
  payment_method: PaymentMethod | null;
  payment_reference: string | null;
  patient_name: string | null;
  label_number: number | null;
  invoice_number: string | null;
  prescriber_name: string | null;
  lines: SaleDetailLine[];
}

export const SALES_PAGE_SIZE = 25;

const num = (v: unknown) => Number(v ?? 0);

export async function fetchSalePreview(doctorId: string, lines: { itemId: string; qty: number }[]): Promise<SalePreview> {
  const { data, error } = await supabase.rpc("get_pharmacy_sale_preview", {
    _doctor_id: doctorId,
    _lines: lines.map((l) => ({ item_id: l.itemId, qty: l.qty })),
  });
  if (error) throw new Error(error.message);
  const p = data as unknown as SalePreview;
  return {
    total: num(p.total), gst_total: num(p.gst_total), all_ok: !!p.all_ok,
    lines: (p.lines ?? []).map((l) => ({
      ...l, amount: num(l.amount), gst_amount: num(l.gst_amount), sellable_qty: num(l.sellable_qty),
      qty: l.qty === null ? null : num(l.qty), unit_price: l.unit_price === null ? null : num(l.unit_price),
      pack_size: l.pack_size === null ? null : num(l.pack_size),
      batches: (l.batches ?? []).map((b) => ({ ...b, qty: num(b.qty), mrp: num(b.mrp) })),
    })),
  };
}

export async function fetchSalesPage(doctorId: string, f: SaleFilters, page: number): Promise<SalesPage> {
  const { data, error } = await supabase.rpc("get_pharmacy_sales_page", {
    _doctor_id: doctorId,
    _search: f.search.trim() || undefined,
    _status: f.status || undefined,
    _from: f.from || undefined,
    _to: f.to || undefined,
    _limit: SALES_PAGE_SIZE,
    _offset: page * SALES_PAGE_SIZE,
  });
  if (error) throw new Error(error.message);
  const p = data as unknown as SalesPage;
  return {
    total: num(p.total), sum_total: num(p.sum_total), sum_gst: num(p.sum_gst),
    unpaid_count: num(p.unpaid_count), unpaid_amount: num(p.unpaid_amount),
    rows: (p.rows ?? []).map((r) => ({ ...r, total_amount: num(r.total_amount), gst_amount: num(r.gst_amount), line_count: num(r.line_count) })),
  };
}

export async function fetchSaleDetail(saleId: string): Promise<SaleDetail> {
  const { data, error } = await supabase.rpc("get_pharmacy_sale_detail", { _sale_id: saleId });
  if (error) throw new Error(error.message);
  const d = data as unknown as SaleDetail;
  return {
    ...d, total_amount: num(d.total_amount), gst_amount: num(d.gst_amount),
    lines: (d.lines ?? []).map((l) => ({
      ...l, qty: num(l.qty), unit_price: num(l.unit_price), gst_rate: num(l.gst_rate), line_total: num(l.line_total),
      returned_qty: num(l.returned_qty), returnable_qty: num(l.returnable_qty),
    })),
  };
}

export async function markSalePaid(saleId: string, method: PaymentMethod, reference: string | null): Promise<void> {
  const { error } = await supabase.rpc("mark_pharmacy_sale_paid", { _sale_id: saleId, _method: method, _reference: reference ?? undefined });
  if (error) throw new Error(error.message);
}

export const PAYMENT_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", online: "Online" };
export const STATUS_LABEL: Record<SaleStatus, string> = { paid: "Paid", unpaid: "Pay later", refunded: "Refunded" };

const SALE_ERRORS: Record<string, string> = {
  INSUFFICIENT_STOCK: "Not enough stock", GST_RATE_NOT_SET: "No GST rate set (set it in the Catalog)",
  ITEM_NOT_FOUND: "Not in your catalog", INVALID_QTY: "Quantity must be above zero",
  ALREADY_PAID: "This sale is already paid.", INVALID_DATE_RANGE: "The start date is after the end date.",
};
/** Plain text for a preview line error or an RPC failure. */
export const saleIssueText = (code: string | null | undefined) => (code ? SALE_ERRORS[code] ?? code : "");
