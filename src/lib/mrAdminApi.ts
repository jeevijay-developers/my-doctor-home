// Super Admin side of the MR commission feature. Every write goes through a database function that checks
// mr.manage itself, validates, and writes the audit log; the browser only sends the values. The generated supabase
// types do not know these tables/functions until regenerated, so calls go through one untyped door.
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
// Resolved at call time (not import time), so a test can swap the client after this module is loaded.
const db = {
  from: (...args: [string]) => (supabase as any).from(...args),
  rpc: (...args: [string, Record<string, unknown>?]) => (supabase as any).rpc(...args),
};

export interface SettingField {
  key: string;
  label: string;
  hint: string;
  suffix: string;
  min: number;
  max: number;
  integer: boolean;
  group: "commission" | "discount";
}

// Limits mirror validate_mr_commission_setting (the database checks them again). No default values live here.
export const SETTING_FIELDS: SettingField[] = [
  { key: "mr_commission_tier1_percent", label: "Commission, first cycles", hint: "Percent of what the doctor pays, for the first cycles.", suffix: "%", min: 0, max: 100, integer: false, group: "commission" },
  { key: "mr_commission_tier1_cycles", label: "First cycles that use this rate", hint: "Cycles 1 to this number earn the first rate.", suffix: "cycles", min: 1, max: 60, integer: true, group: "commission" },
  { key: "mr_commission_tier2_percent", label: "Commission, later cycles", hint: "Percent for the cycles after the first ones, up to the maximum.", suffix: "%", min: 0, max: 100, integer: false, group: "commission" },
  { key: "mr_commission_max_cycles", label: "Maximum cycles that earn", hint: "Nothing is earned after this cycle.", suffix: "cycles", min: 1, max: 60, integer: true, group: "commission" },
  { key: "mr_commission_gst_percent", label: "GST backed out before commission", hint: "0 = commission on the amount as paid.", suffix: "%", min: 0, max: 50, integer: false, group: "commission" },
  { key: "mr_annual_split_months", label: "Annual payment split into", hint: "An annual payment earns in this many monthly slices.", suffix: "slices", min: 1, max: 36, integer: true, group: "commission" },
  { key: "mr_doctor_discount_percent", label: "Doctor discount (MR referral)", hint: "Percent off for a doctor linked to an MR. 0 = off.", suffix: "%", min: 0, max: 50, integer: false, group: "discount" },
  { key: "mr_doctor_discount_payments", label: "Discount applies to the first", hint: "Number of the doctor's real plan payments. 0 = off.", suffix: "payments", min: 0, max: 60, integer: true, group: "discount" },
];

export async function fetchMrSettings(): Promise<Record<string, number>> {
  const { data, error } = await db.from("mr_commission_settings").select("key, value");
  if (error) throw new Error(error.message);
  const out: Record<string, number> = {};
  for (const r of (data ?? []) as { key: string; value: number }[]) out[r.key] = Number(r.value);
  return out;
}

export async function saveMrSettings(values: Record<string, number>): Promise<void> {
  const { error } = await db.rpc("set_mr_commission_settings", { _values: values });
  if (error) throw new Error(error.message);
}

export interface MrOverride {
  tier1_percent: number | null;
  tier2_percent: number | null;
  max_cycles: number | null;
  reason: string | null;
  updated_at: string | null;
}

export async function fetchMrOverride(mrId: string): Promise<MrOverride | null> {
  const { data, error } = await db.from("mr_commission_overrides")
    .select("tier1_percent, tier2_percent, max_cycles, reason, updated_at").eq("mr_id", mrId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    tier1_percent: data.tier1_percent === null ? null : Number(data.tier1_percent),
    tier2_percent: data.tier2_percent === null ? null : Number(data.tier2_percent),
    max_cycles: data.max_cycles === null ? null : Number(data.max_cycles),
    reason: data.reason ?? null,
    updated_at: data.updated_at ?? null,
  };
}

export async function saveMrOverride(
  mrId: string, v: { tier1: number | null; tier2: number | null; maxCycles: number | null }, reason: string,
): Promise<void> {
  const { error } = await db.rpc("set_mr_commission_override", {
    _mr_id: mrId, _tier1_percent: v.tier1, _tier2_percent: v.tier2, _max_cycles: v.maxCycles, _reason: reason,
  });
  if (error) throw new Error(error.message);
}

export type CommissionStatus = "scheduled" | "pending" | "approved" | "paid" | "reversed";

export interface AdminCommissionRow {
  id: string;
  mrId: string | null;
  mrName: string;
  mrCode: string | null;
  /** the MR's account was deleted; name and code come from the snapshot on the row */
  mrDeleted: boolean;
  doctorLabel: string;
  paymentId: string | null;
  cycleNo: number;
  sliceNo: number;
  slicesTotal: number;
  grossAmount: number;
  rate: number;
  commission: number;
  status: CommissionStatus;
  dueAt: string;
  paidAt: string | null;
  reference: string | null;
  reverseReason: string | null;
}

export const COMMISSION_LIMIT = 500;

/** @param month "YYYY-MM" (IST, by due date) */
export async function fetchAdminCommissions(f: { mrId?: string; status?: string; month?: string }): Promise<AdminCommissionRow[]> {
  let q = db.from("mr_commissions")
    .select("id, mr_id, doctor_label, payment_id, cycle_no, slice_no, slices_total, gross_amount, rate, commission, status, due_at, paid_at, payment_reference, reverse_reason, mr_name_snapshot, mr_code_snapshot, mr:mr_profiles(full_name, mr_code)")
    .order("due_at", { ascending: false })
    .limit(COMMISSION_LIMIT);
  if (f.mrId) q = q.eq("mr_id", f.mrId);
  if (f.status && f.status !== "all") q = q.eq("status", f.status);
  if (f.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(f.month)) {
    const [y, m] = f.month.split("-").map(Number);
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    q = q.gte("due_at", `${f.month}-01T00:00:00+05:30`).lt("due_at", `${next}-01T00:00:00+05:30`);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: r.id,
    mrId: r.mr_id,
    // A deleted MR leaves mr empty; the snapshot on the row keeps their name and code.
    mrName: r.mr?.full_name ?? r.mr_name_snapshot ?? "MR",
    mrCode: r.mr?.mr_code ?? r.mr_code_snapshot ?? null,
    mrDeleted: !r.mr_id,
    doctorLabel: r.doctor_label ?? "Doctor",
    paymentId: r.payment_id ?? null,
    cycleNo: Number(r.cycle_no),
    sliceNo: Number(r.slice_no),
    slicesTotal: Number(r.slices_total),
    grossAmount: Number(r.gross_amount),
    rate: Number(r.rate),
    commission: Number(r.commission),
    status: r.status,
    dueAt: r.due_at,
    paidAt: r.paid_at ?? null,
    reference: r.payment_reference ?? null,
    reverseReason: r.reverse_reason ?? null,
  }));
}

export async function approveCommissions(ids: string[]): Promise<number> {
  const { data, error } = await db.rpc("approve_mr_commissions", { _ids: ids });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export async function markCommissionsPaid(ids: string[], reference: string): Promise<number> {
  const { data, error } = await db.rpc("mark_mr_commissions_paid", { _ids: ids, _reference: reference });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export async function reverseCommission(paymentId: string, reason: string): Promise<number> {
  const { data, error } = await db.rpc("reverse_mr_commission", { _payment_id: paymentId, _reason: reason });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

// ---- MRs list summary, an MR's doctors, regenerate code, reassign doctor (migration 20261209120000) ----

export interface MrSummary {
  mrId: string;
  doctorsLinked: number;
  paidDoctors: number;
  earned: number;
  pending: number;
  paidOut: number;
}

/** One call for every MR (needs mr.view). */
export async function fetchMrSummaries(): Promise<Record<string, MrSummary>> {
  const { data, error } = await db.rpc("admin_mr_summary");
  if (error) throw new Error(error.message);
  const out: Record<string, MrSummary> = {};
  for (const r of (data ?? []) as Record<string, any>[]) {
    out[r.mr_id] = {
      mrId: r.mr_id,
      doctorsLinked: Number(r.doctors_linked),
      paidDoctors: Number(r.paid_doctors),
      earned: Number(r.earned),
      pending: Number(r.pending),
      paidOut: Number(r.paid_out),
    };
  }
  return out;
}

export interface MrDoctorRow {
  doctorId: string;
  fullName: string;
  clinicName: string | null;
  city: string | null;
  planTier: string | null;
  planStatus: string | null;
  onboarded: boolean;
  signedUpAt: string;
}

export async function fetchMrDoctors(mrId: string): Promise<MrDoctorRow[]> {
  const { data, error } = await db.rpc("admin_get_mr_doctors", { _mr_id: mrId });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    doctorId: r.doctor_id,
    fullName: r.full_name ?? "Doctor",
    clinicName: r.clinic_name ?? null,
    city: r.city ?? null,
    planTier: r.plan_tier ?? null,
    planStatus: r.plan_status ?? null,
    onboarded: !!r.onboarded,
    signedUpAt: r.signed_up_at,
  }));
}

/** Returns the new MR code. */
export async function regenerateMrCode(mrId: string, reason: string): Promise<string> {
  const { data, error } = await db.rpc("admin_regenerate_mr_code", { _mr_id: mrId, _reason: reason });
  if (error) throw new Error(error.message);
  return String(data);
}

/** mrId null = unlink the doctor from any MR. */
export async function setDoctorMr(doctorId: string, mrId: string | null, reason: string): Promise<void> {
  const { error } = await db.rpc("admin_set_doctor_mr", { _doctor_id: doctorId, _mr_id: mrId, _reason: reason });
  if (error) throw new Error(error.message);
}

export interface MrPick { id: string; fullName: string; phone: string; mrCode: string | null; city: string | null; state: string | null }

/** Approved MRs matching a name, phone or MR code (for the Reassign picker). */
export async function searchApprovedMrs(term: string, excludeId?: string | null): Promise<MrPick[]> {
  const t = term.trim().replace(/[%,()*]/g, "");
  let q = db.from("mr_profiles").select("id, full_name, phone, mr_code, city, state").eq("status", "approved").limit(20).order("full_name");
  if (t) q = q.or(`full_name.ilike.%${t}%,phone.ilike.%${t}%,mr_code.ilike.%${t}%`);
  if (excludeId) q = q.neq("id", excludeId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    id: r.id, fullName: r.full_name, phone: r.phone, mrCode: r.mr_code ?? null, city: r.city ?? null, state: r.state ?? null,
  }));
}

// ---- MR detail page: full details + totals, and the full referred-doctors list (migration 20261209130000) ----

export interface MrDetail {
  id: string;
  fullName: string;
  phone: string;
  mrCode: string | null;
  state: string | null;
  city: string | null;
  company: string | null;
  email: string | null;
  status: string;
  createdAt: string;
  onboardingCompleted: boolean;
  payoutVerified: boolean;
  lastSignInAt: string | null;
  doctorsLinked: number;
  paidDoctors: number;
  earned: number;
  pending: number;
  paidOut: number;
}

export async function fetchMrDetail(mrId: string): Promise<MrDetail | null> {
  const { data, error } = await db.rpc("admin_get_mr_detail", { _mr_id: mrId });
  if (error) throw new Error(error.message);
  const r = (Array.isArray(data) ? data[0] : data) as Record<string, any> | undefined;
  if (!r) return null;
  return {
    id: r.id,
    fullName: r.full_name,
    phone: r.phone,
    mrCode: r.mr_code ?? null,
    state: r.state ?? null,
    city: r.city ?? null,
    company: r.company ?? null,
    email: r.email ?? null,
    status: r.status,
    createdAt: r.created_at,
    onboardingCompleted: !!r.onboarding_completed,
    payoutVerified: !!r.payout_verified,
    lastSignInAt: r.last_sign_in_at ?? null,
    doctorsLinked: Number(r.doctors_linked),
    paidDoctors: Number(r.paid_doctors),
    earned: Number(r.earned),
    pending: Number(r.pending),
    paidOut: Number(r.paid_out),
  };
}

export interface MrDoctorFull {
  doctorId: string;
  fullName: string;
  specialization: string | null;
  clinicName: string | null;
  city: string | null;
  phone: string | null;
  signedUpAt: string;
  status: "onboarding" | "unpaid" | "paid" | "expired";
  isTest: boolean;
  planTier: string | null;
  planBillingPeriod: string | null;
  planEnd: string | null;
  trialActive: boolean;
  trialDaysLeft: number | null;
  earned: number;
}

export async function fetchMrDoctorsFull(mrId: string): Promise<MrDoctorFull[]> {
  const { data, error } = await db.rpc("admin_get_mr_doctors_v2", { _mr_id: mrId });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, any>[]).map((r) => ({
    doctorId: r.doctor_id,
    fullName: r.full_name ?? "Doctor",
    specialization: r.specialization ?? null,
    clinicName: r.clinic_name ?? null,
    city: r.city ?? null,
    phone: r.phone ?? null,
    signedUpAt: r.signed_up_at,
    status: r.status,
    isTest: !!r.is_test,
    planTier: r.plan_tier ?? null,
    planBillingPeriod: r.plan_billing_period ?? null,
    planEnd: r.plan_end ?? null,
    trialActive: !!r.trial_active,
    trialDaysLeft: r.trial_days_left === null || r.trial_days_left === undefined ? null : Number(r.trial_days_left),
    earned: Number(r.earned),
  }));
}
