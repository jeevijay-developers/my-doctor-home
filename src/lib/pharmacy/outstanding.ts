// Pay-later (outstanding) balances: typed wrappers over get_pharmacy_outstanding / mark_pharmacy_sales_paid.
import { supabase } from "@/integrations/supabase/client";
import { indianMobileForWhatsApp } from "@/lib/pharmacy/poDocument";

export type CollectMethod = "cash" | "upi" | "card";
export const MAX_COLLECT_BILLS = 100;
export const OUTSTANDING_CUSTOMER_LIMIT = 200;

export interface OutstandingBill { id: string; label_number: number | null; invoice_number: string | null; created_at: string; days: number; amount: number }
export interface OutstandingCustomer {
  key: string;
  patient_id: string | null;
  name: string;
  phone: string | null;
  bill_count: number;
  total: number;
  oldest_at: string | null;
  oldest_days: number;
  bills: OutstandingBill[];
}
export interface AgingBucket { count: number; amount: number }
export interface Outstanding {
  total_amount: number;
  bill_count: number;
  customer_count: number;
  oldest_days: number;
  aging: { d0_7: AgingBucket; d8_30: AgingBucket; d31_plus: AgingBucket };
  truncated: boolean;
  customers: OutstandingCustomer[];
}

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const bucket = (v: unknown): AgingBucket => { const o = obj(v); return { count: num(o.count), amount: num(o.amount) }; };

/** Validates the RPC Json; every missing field falls back to zero/empty so a bad payload never crashes the page. */
export function parseOutstanding(data: unknown): Outstanding {
  const d = obj(data);
  const aging = obj(d.aging);
  const customers = arr(d.customers).map((c, i): OutstandingCustomer => {
    const o = obj(c);
    const bills = arr(o.bills).map((b): OutstandingBill => {
      const x = obj(b);
      return {
        id: String(x.id ?? ""), label_number: x.label_number == null ? null : num(x.label_number), invoice_number: str(x.invoice_number),
        created_at: String(x.created_at ?? ""), days: num(x.days), amount: num(x.amount),
      };
    }).filter((b) => b.id);
    return {
      key: String(o.key ?? o.patient_id ?? `c${i}`), patient_id: str(o.patient_id), name: str(o.name) ?? "Walk-in", phone: str(o.phone),
      bill_count: num(o.bill_count) || bills.length, total: num(o.total), oldest_at: str(o.oldest_at), oldest_days: num(o.oldest_days), bills,
    };
  });
  return {
    total_amount: num(d.total_amount), bill_count: num(d.bill_count), customer_count: num(d.customer_count), oldest_days: num(d.oldest_days),
    aging: { d0_7: bucket(aging.d0_7), d8_30: bucket(aging.d8_30), d31_plus: bucket(aging.d31_plus) },
    truncated: !!d.truncated, customers,
  };
}

export async function fetchOutstanding(doctorId: string): Promise<Outstanding> {
  const { data, error } = await supabase.rpc("get_pharmacy_outstanding", { _doctor_id: doctorId });
  if (error) throw new Error(error.message);
  return parseOutstanding(data);
}

/** Settles the bills in one go (all or nothing). Returns how many were settled. */
export async function collectBills(ids: string[], method: CollectMethod): Promise<number> {
  const { data, error } = await supabase.rpc("mark_pharmacy_sales_paid", { _sale_ids: ids, _method: method });
  if (error) throw new Error(error.message);
  return num(data);
}

const MESSAGES: Record<string, string> = {
  FORBIDDEN: "You do not have permission to collect payments.",
  NOT_FOUND: "One of these bills was not found for this clinic.",
  ALREADY_PAID: "One of these bills is already paid. Refresh the list and try again.",
  NOTHING_SELECTED: "Select at least one bill.",
  TOO_MANY: `You can collect at most ${MAX_COLLECT_BILLS} bills at a time.`,
  PAYMENT_METHOD_INVALID: "Choose a valid payment method.",
};
/** Plain sentence for an error from the wrappers above. */
export function outstandingErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) return "Something went wrong. Please try again.";
  const code = Object.keys(MESSAGES).find((c) => err.message.includes(c));
  return code ? MESSAGES[code] : err.message || "Something went wrong. Please try again.";
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const rupees = (n: number) => `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export function reminderText(clinicName: string | null | undefined, c: Pick<OutstandingCustomer, "name" | "total" | "bill_count">): string {
  return `Hello ${c.name}, you have a pending balance of ${rupees(c.total)} (${plural(c.bill_count, "bill")}) at ${clinicName?.trim() || "our pharmacy"}. Please pay at your convenience. Thank you.`;
}

/** wa.me link for an Indian mobile, else null. */
export function reminderHref(phone: string | null | undefined, text: string): string | null {
  const n = indianMobileForWhatsApp(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}

/** "Today", "1 day", "12 days". */
export function agingLabel(days: number): string {
  const d = Math.max(0, Math.floor(num(days)));
  return d === 0 ? "Today" : d === 1 ? "1 day" : `${d} days`;
}
