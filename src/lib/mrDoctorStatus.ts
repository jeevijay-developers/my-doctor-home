import { formatIstDate } from "@/lib/istDate";

// One clear status per doctor in the MR panel. The database decides it (get_my_mr_doctor_list, `status`); this file
// only names, colours and describes it. Rows from the older list (no `status`) are mapped from their old columns.

export type MrDoctorStatus = "onboarding" | "unpaid" | "paid" | "expired";
export type MrStatusFilter = "all" | MrDoctorStatus;

export const STATUS_FILTERS: { value: MrStatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "onboarding", label: "Onboarding" },
  { value: "unpaid", label: "Unpaid" },
  { value: "paid", label: "Paid" },
  { value: "expired", label: "Expired" },
];

/** The fields of a doctor row that decide the status. */
export interface StatusFields {
  status?: MrDoctorStatus;
  is_test?: boolean;
  plan_tier?: string | null;
  plan_billing_period?: string | null;
  plan_end?: string | null;
  trial_active?: boolean;
  trial_days_left?: number | null;
  // older list
  onboarding_status?: "onboarding" | "live";
  plan_status?: "trial" | "paying" | "expired";
}

export function resolveStatus(d: StatusFields): MrDoctorStatus {
  if (d.status) return d.status;
  if (d.onboarding_status === "onboarding") return "onboarding";
  if (d.plan_status === "paying") return "paid";
  // The old list cannot tell "had a paid plan" from "never paid", so it never claims Expired.
  return "unpaid";
}

const TONE: Record<string, string> = {
  onboarding: "bg-slate-100 dark:bg-muted text-slate-600 dark:text-muted-foreground",
  unpaid: "bg-[#FEF3C7] dark:bg-amber-500/20 text-[#92400E] dark:text-amber-300",
  paid: "bg-[#D1FAE5] dark:bg-emerald-500/20 text-[#065F46] dark:text-emerald-300",
  paid_test: "bg-slate-100 dark:bg-muted text-slate-600 dark:text-muted-foreground",
  expired: "bg-[#FEE2E2] dark:bg-red-500/20 text-[#991B1B] dark:text-red-300",
};

export function statusBadgeOf(d: StatusFields): { label: string; className: string } {
  const s = resolveStatus(d);
  if (s === "paid" && d.is_test) return { label: "Paid (test)", className: TONE.paid_test };
  const label = { onboarding: "Onboarding", unpaid: "Unpaid", paid: "Paid", expired: "Expired" }[s];
  return { label, className: TONE[s] };
}

const TIER = (t: string) => (t === "premium" ? "Premium" : "Pro");

/** "Premium · Yearly", or null when the plan is not known. */
export function planLine(d: StatusFields): string | null {
  if (!d.plan_tier) return null;
  return `${TIER(d.plan_tier)} · ${d.plan_billing_period === "yearly" ? "Yearly" : "Monthly"}`;
}

/** The small lines under the badge. */
export function statusDetail(d: StatusFields): string[] {
  const s = resolveStatus(d);
  if (s === "unpaid") {
    if (d.trial_active === undefined) return []; // older list: nothing reliable to say
    if (!d.trial_active) return ["Trial ended"];
    const n = d.trial_days_left;
    return [n ? `Free trial · ${n} ${n === 1 ? "day" : "days"} left` : "Free trial"];
  }
  if (s === "paid") {
    const lines: string[] = [];
    const plan = planLine(d);
    if (plan) lines.push(plan);
    if (d.plan_end) lines.push(`Ends on ${formatIstDate(d.plan_end)}`);
    return lines;
  }
  return [];
}
