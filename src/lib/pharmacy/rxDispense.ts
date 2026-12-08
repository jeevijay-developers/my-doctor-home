// Client side of "dispense a prescription" (migration 20261208100000_rx_dispense_flow.sql).
// The pure helpers mirror the SQL (rx_norm / rx_med_key / rx_prescribed_qty / rx_medicine_done): the database is the
// guard, these only let the screen show the same numbers before the person presses the button.
import { supabase } from "@/integrations/supabase/client";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

/** Same as SQL rx_norm: lower case, collapsed spaces. */
export const rxNorm = (s: string | null | undefined): string => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** What a prescription medicine is called on a sale line (and how the database identifies it). */
export const prescribedLabel = (m: Pick<MedicineItem, "name" | "strength">): string =>
  `${m.name ?? ""} ${m.strength ?? ""}`.trim().replace(/\s+/g, " ");

export const medicineKey = (m: Pick<MedicineItem, "name" | "strength">): string => rxNorm(prescribedLabel(m));

/** Doses per day x days, or null when either is missing (same as SQL rx_prescribed_qty). */
export function prescribedQty(m: Pick<MedicineItem, "morning" | "afternoon" | "evening" | "durationDays">): number | null {
  const perDay = (m.morning || 0) + (m.afternoon || 0) + (m.evening || 0);
  return perDay > 0 && m.durationDays > 0 ? perDay * m.durationDays : null;
}

/** Same as SQL rx_medicine_done: course covered, or (unknown course) anything given. */
export const medicineDone = (prescribed: number | null, dispensed: number): boolean =>
  prescribed === null ? dispensed > 0 : dispensed >= prescribed;

export type RxState = "none" | "partial" | "full";

export interface RxMedicineProgress {
  key: string;
  name: string | null;
  strength: string | null;
  prescribed_qty: number | null;
  dispensed_qty: number;
  remaining_qty: number | null;
  done: boolean;
}
export interface RxSaleRef {
  id: string;
  created_at: string;
  label_number: number | null;
  invoice_number: string | null;
  payment_status: "paid" | "unpaid" | "refunded";
  payment_method: string | null;
  total_amount: number;
}
export interface RxStatus {
  state: RxState;
  issued_on: string | null;
  today: string | null;
  legacy: boolean;
  medicines: RxMedicineProgress[];
  sales: RxSaleRef[];
}

const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const stateOf = (v: unknown): RxState => (v === "partial" || v === "full" ? v : "none");

/** Tolerant parse of get_prescription_dispense_status. */
export function parseRxStatus(raw: unknown): RxStatus {
  const r = (raw ?? {}) as Record<string, unknown>;
  const meds = Array.isArray(r.medicines) ? (r.medicines as Record<string, unknown>[]) : [];
  const sales = Array.isArray(r.sales) ? (r.sales as Record<string, unknown>[]) : [];
  return {
    state: stateOf(r.state),
    issued_on: typeof r.issued_on === "string" ? r.issued_on : null,
    today: typeof r.today === "string" ? r.today : null,
    legacy: r.legacy === true,
    medicines: meds.map((m) => ({
      key: String(m.key ?? ""),
      name: (m.name as string | null) ?? null,
      strength: (m.strength as string | null) ?? null,
      prescribed_qty: m.prescribed_qty === null || m.prescribed_qty === undefined ? null : num(m.prescribed_qty),
      dispensed_qty: num(m.dispensed_qty),
      remaining_qty: m.remaining_qty === null || m.remaining_qty === undefined ? null : num(m.remaining_qty),
      done: m.done === true,
    })),
    sales: sales.map((s) => ({
      id: String(s.id),
      created_at: String(s.created_at ?? ""),
      label_number: s.label_number === null || s.label_number === undefined ? null : num(s.label_number),
      invoice_number: (s.invoice_number as string | null) ?? null,
      payment_status: (s.payment_status as RxSaleRef["payment_status"]) ?? "unpaid",
      payment_method: (s.payment_method as string | null) ?? null,
      total_amount: num(s.total_amount),
    })),
  };
}

export async function fetchRxStatus(prescriptionId: string): Promise<RxStatus> {
  const { data, error } = await supabase.rpc("get_prescription_dispense_status", { _prescription_id: prescriptionId });
  if (error) throw new Error(error.message);
  return parseRxStatus(data);
}

export interface RxSummaryEntry { state: Exclude<RxState, "none">; sale_id: string | null; unpaid: boolean }
export type RxSummary = Record<string, RxSummaryEntry>;

/** One call for a page of prescriptions. Prescriptions that were never dispensed are simply absent. */
export async function fetchRxSummary(prescriptionIds: string[]): Promise<RxSummary> {
  if (prescriptionIds.length === 0) return {};
  const { data, error } = await supabase.rpc("get_prescriptions_dispense_summary", { _ids: prescriptionIds.slice(0, 200) });
  if (error) throw new Error(error.message);
  const out: RxSummary = {};
  for (const [id, v] of Object.entries((data ?? {}) as Record<string, Record<string, unknown>>)) {
    const state = stateOf(v?.state);
    if (state === "none") continue;
    out[id] = { state, sale_id: (v.sale_id as string | null) ?? null, unpaid: v.unpaid === true };
  }
  return out;
}

export const STATE_LABEL: Record<RxState, string> = { none: "Not dispensed", partial: "Partly dispensed", full: "Dispensed" };

/** Quantity to start a row with: what is still to give, else the full course, else 1. */
export function suggestedQty(m: MedicineItem, progress: RxMedicineProgress | undefined): number {
  const course = prescribedQty(m);
  if (progress && course !== null) {
    if (progress.remaining_qty !== null && progress.remaining_qty > 0) return progress.remaining_qty;
    if (progress.done) return course; // dispensing again on purpose: offer the full course
  }
  return course ?? 1;
}

/** The progress row for a prescription medicine, matched the same way the database matches it. */
export function progressFor(m: Pick<MedicineItem, "name" | "strength">, list: RxMedicineProgress[]): RxMedicineProgress | undefined {
  const k = medicineKey(m);
  return list.find((p) => p.key === k);
}

export const OLD_RX_DAYS = 30;
/** Whole days between two YYYY-MM-DD dates (never negative); null when either is missing. */
export function rxAgeDays(issuedOn: string | null, today: string | null): number | null {
  if (!issuedOn || !today) return null;
  const a = Date.parse(`${issuedOn.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(Math.round((b - a) / 864e5), 0);
}
