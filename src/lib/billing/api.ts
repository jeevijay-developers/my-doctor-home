/* eslint-disable @typescript-eslint/no-explicit-any -- untyped door to RPCs and legacy rows */
// Untyped door to the billing RPCs (migration 20261206130000). Every function returns null when the
// RPC is missing, errors or answers in an odd shape, so the page can fall back to the old behaviour.
import { supabase } from "@/integrations/supabase/client";
import type { BillingSummary, Invoice, RawBilling, SummaryParams, TxRow } from "./types";

const rpc = async (name: string, args: Record<string, unknown>): Promise<any | null> => {
  try {
    const res = await (supabase as any).rpc(name, args);
    if (!res || res.error) return null;
    const d = res.data;
    return d && typeof d === "object" && d.ok === true ? d : null;
  } catch {
    return null;
  }
};

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const bucketOk = (b: any) => !!b && num(b.count) && num(b.total);

/** IST day boundaries as ISO instants (yyyy-MM-dd -> start / end of that day in India). */
export const istStart = (d: string | null) => (d ? `${d}T00:00:00+05:30` : null);
export const istEnd = (d: string | null) => (d ? `${d}T23:59:59.999+05:30` : null);

export async function fetchBillingSummary(p: SummaryParams): Promise<BillingSummary | null> {
  const d = await rpc("get_billing_summary", {
    _from: istStart(p.from), _to: istEnd(p.to),
    _practitioner_id: p.practitionerId, _unattributed: p.unattributed,
    _card_from: p.cardFrom, _card_to: p.cardTo,
    _day: p.day, _week_from: p.weekFrom, _week_to: p.weekTo,
  });
  if (!d) return null;
  const m = d.modes, c = d.counts;
  const ok =
    num(d.total_gross) && num(d.total_net) && num(d.day_gross) && num(d.week_gross) && num(d.period_gross) &&
    num(d.period_net) && num(d.paid_total) && num(d.invoice_count) &&
    m && bucketOk(m.cash) && bucketOk(m.upi) && bucketOk(m.card) && bucketOk(m.online) && bucketOk(m.unrecorded) &&
    c && num(c.paid) && num(c.pending) && num(c.pay_at_clinic) && num(c.refunded) && num(c.total);
  return ok ? (d as BillingSummary) : null;
}

export type TxQuery = {
  from: string | null; to: string | null;
  practitionerId: string | null; unattributed: boolean;
  status: string; mode: string; search?: string | null;
  limit: number; offset: number;
};

export async function fetchBillingTransactions(q: TxQuery): Promise<{ total: number; rows: TxRow[] } | null> {
  const d = await rpc("get_billing_transactions", {
    _from: istStart(q.from), _to: istEnd(q.to),
    _practitioner_id: q.practitionerId, _search: q.search ?? null, _status: q.status,
    _limit: q.limit, _offset: q.offset, _mode: q.mode, _unattributed: q.unattributed,
  });
  if (!d || !num(d.total) || !Array.isArray(d.rows)) return null;
  return { total: d.total, rows: d.rows as TxRow[] };
}

export async function fetchBillingInvoices(
  practitionerId: string | null, unattributed: boolean, limit: number, offset: number,
): Promise<{ total: number; rows: Invoice[] } | null> {
  const d = await rpc("get_billing_invoices", {
    _practitioner_id: practitionerId, _unattributed: unattributed, _limit: limit, _offset: offset,
  });
  if (!d || !num(d.total) || !Array.isArray(d.rows)) return null;
  return { total: d.total, rows: d.rows as Invoice[] };
}

/** Every transaction matching the filters, for the CSV export (pages of 1,000). Null if any page fails. */
export async function fetchAllBillingTransactions(
  q: Omit<TxQuery, "limit" | "offset">,
  onProgress?: (done: number, total: number) => void,
): Promise<TxRow[] | null> {
  const rows: TxRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await fetchBillingTransactions({ ...q, limit: 1000, offset });
    if (!page) return null;
    rows.push(...page.rows);
    onProgress?.(rows.length, page.total);
    if (page.rows.length < 1000 || rows.length >= page.total) break;
  }
  return rows;
}

/** The original behaviour: read every row of the four tables in pages of 1,000. Throws on any failure. */
export async function fetchRawBilling(doctorId: string): Promise<RawBilling> {
  const fetchAll = async (build: () => any) => {
    const rows: any[] = [];
    for (let from = 0; ; from += 1000) {
      const res = await build().range(from, from + 999);
      if (res?.error) throw res.error;
      const chunk = res?.data;
      if (!Array.isArray(chunk)) throw new Error("Unexpected response");
      rows.push(...chunk);
      if (chunk.length < 1000) break;
    }
    return rows;
  };
  const [appointments, invoices, ledger, payments] = await Promise.all([
    fetchAll(() => supabase.from("appointments").select("*").eq("doctor_id", doctorId).order("date", { ascending: false }).order("id")),
    fetchAll(() => (supabase.from("invoices" as any) as any).select("*").eq("doctor_id", doctorId).order("created_at", { ascending: false }).order("id")),
    fetchAll(() => (supabase.from("doctor_ledger" as any) as any).select("*").eq("doctor_id", doctorId).order("created_at", { ascending: false }).order("id")),
    fetchAll(() => (supabase.from("payments" as any) as any).select("*").eq("doctor_id", doctorId).order("created_at", { ascending: false }).order("id")),
  ]);
  return { appointments, invoices, ledger, payments };
}
