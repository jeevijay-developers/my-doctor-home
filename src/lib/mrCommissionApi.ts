// The MR dashboard's money figures. Everything comes from two database functions (get_my_commission_summary and
// get_my_mr_doctor_detail); nothing is calculated or hard-coded here. The generated supabase types do not know them
// until they are regenerated, so the calls go through one untyped door.
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args) as Promise<{ data: any; error: { message: string } | null }>;

export interface MrTotals {
  /** pending + approved + paid */
  earned: number;
  /** pending + approved (not yet paid out) */
  pending: number;
  paid: number;
  reversed: number;
}

export interface MrSummaryDoctor extends MrTotals {
  doctorId: string | null;
  label: string;
  cyclesDone: number;
  maxCycles: number;
}

export interface MrCommissionSummary {
  month: string;
  totals: MrTotals;
  lifetime: MrTotals;
  doctors: MrSummaryDoctor[];
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const totals = (t: Record<string, unknown> | null | undefined): MrTotals => ({
  earned: num(t?.earned), pending: num(t?.pending), paid: num(t?.paid), reversed: num(t?.reversed),
});

/** @param month "YYYY-MM" (IST); omitted = the current month. */
export async function getMyCommissionSummary(month?: string): Promise<MrCommissionSummary> {
  const { data, error } = await rpc("get_my_commission_summary", month ? { _month: month } : {});
  if (error) throw new Error(error.message);
  return {
    month: String(data?.month ?? month ?? ""),
    totals: totals(data?.totals),
    lifetime: totals(data?.lifetime),
    doctors: (Array.isArray(data?.doctors) ? data.doctors : []).map((d: Record<string, unknown>) => ({
      doctorId: (d.doctor_id as string | null) ?? null,
      label: String(d.label ?? "Doctor"),
      ...totals(d),
      cyclesDone: num(d.cycles_done),
      maxCycles: num(d.max_cycles),
    })),
  };
}

export type MrLineStatus = "scheduled" | "pending" | "approved" | "paid" | "reversed" | "estimated";

export interface MrCommissionLine {
  cycleNo: number;
  sliceNo: number;
  slicesTotal: number;
  billingPeriod: "monthly" | "annual";
  paidAt: string | null;
  dueAt: string;
  amountPaid: number;
  rate: number;
  commission: number;
  status: MrLineStatus;
  /** the one predicted next monthly cycle: not stored, may change */
  estimated: boolean;
}

export interface MrDoctorDetail {
  doctor: {
    doctorId: string;
    fullName: string;
    clinicName: string | null;
    city: string | null;
    specialization: string | null;
    signedUpAt: string;
    onboardingCompleted: boolean;
    trialStart: string | null;
    trialEnd: string | null;
    planTier: string | null;
    planStatus: string | null;
    planEnd: string | null;
    billingPeriod: "monthly" | "annual";
    paying: boolean;
  };
  cyclesDone: number;
  maxCycles: number;
  firstPaymentAt: string | null;
  lines: MrCommissionLine[];
}

export async function getMyMrDoctorDetail(doctorId: string): Promise<MrDoctorDetail> {
  const { data, error } = await rpc("get_my_mr_doctor_detail", { _doctor_id: doctorId });
  if (error) throw new Error(error.message);
  const d = data?.doctor ?? {};
  return {
    doctor: {
      doctorId: String(d.doctor_id ?? doctorId),
      fullName: String(d.full_name ?? ""),
      clinicName: d.clinic_name ?? null,
      city: d.city ?? null,
      specialization: d.specialization ?? null,
      signedUpAt: String(d.signed_up_at ?? ""),
      onboardingCompleted: Boolean(d.onboarding_completed),
      trialStart: d.trial_start ?? null,
      trialEnd: d.trial_end ?? null,
      planTier: d.plan_tier ?? null,
      planStatus: d.plan_status ?? null,
      planEnd: d.plan_end ?? null,
      billingPeriod: d.billing_period === "annual" ? "annual" : "monthly",
      paying: Boolean(d.paying),
    },
    cyclesDone: num(data?.cycles_done),
    maxCycles: num(data?.max_cycles),
    firstPaymentAt: data?.first_payment_at ?? null,
    lines: (Array.isArray(data?.lines) ? data.lines : []).map((l: Record<string, unknown>) => ({
      cycleNo: num(l.cycle_no),
      sliceNo: num(l.slice_no) || 1,
      slicesTotal: num(l.slices_total) || 1,
      billingPeriod: l.billing_period === "annual" ? "annual" : "monthly",
      paidAt: (l.paid_at as string | null) ?? null,
      dueAt: String(l.due_at ?? ""),
      amountPaid: num(l.amount_paid),
      rate: num(l.rate),
      commission: num(l.commission),
      status: l.status as MrLineStatus,
      estimated: Boolean(l.estimated),
    })),
  };
}
