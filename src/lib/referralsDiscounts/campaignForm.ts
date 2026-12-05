// Pure helpers for the superadmin Referrals / Discounts screens. The limits mirror the SQL in
// 20261205130000_referrals_and_discounts.sql (CHECK constraints and set_referral_discount_settings).
import type { BillingPeriod, CampaignInput, DiscountCampaign, PlanTier, ReferralDiscountSettingKey } from "./api";

export const IST_OFFSET_MS = 330 * 60_000;
export const CODE_RE = /^[A-Z0-9_-]{6,20}$/;

export interface CampaignForm {
  name: string;
  kind: "coupon" | "auto";
  code: string;
  discountType: "percent" | "fixed";
  value: string;
  tiers: PlanTier[];
  periods: BillingPeriod[];
  /** "YYYY-MM-DDTHH:mm" in IST */
  startsAt: string;
  /** "" = no end date */
  endsAt: string;
  /** "" = unlimited */
  maxRedemptions: string;
  /** "" = unlimited */
  perDoctorLimit: string;
  newDoctorsOnly: boolean;
  banner: string;
}

export type CampaignErrors = Partial<Record<keyof CampaignForm, string>>;

/** "2026-12-31T23:59" typed as Indian time -> UTC ISO string. null when not a real date-time. */
export function istLocalToIso(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const t = Date.parse(`${local}:00+05:30`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** UTC ISO string -> "YYYY-MM-DDTHH:mm" as seen in India. */
export function isoToIstLocal(iso: string): string {
  const d = new Date(new Date(iso).getTime() + IST_OFFSET_MS);
  return d.toISOString().slice(0, 16);
}

export function emptyCampaignForm(now: Date = new Date()): CampaignForm {
  return {
    name: "", kind: "coupon", code: "", discountType: "percent", value: "",
    tiers: ["pro", "premium"], periods: ["monthly", "annual"],
    startsAt: isoToIstLocal(now.toISOString()), endsAt: "",
    maxRedemptions: "", perDoctorLimit: "1", newDoctorsOnly: false, banner: "",
  };
}

export function campaignToForm(c: DiscountCampaign): CampaignForm {
  return {
    name: c.name, kind: c.kind, code: c.code ?? "", discountType: c.discount_type, value: String(c.value),
    tiers: [...c.tiers], periods: [...c.periods],
    startsAt: isoToIstLocal(c.starts_at), endsAt: c.ends_at ? isoToIstLocal(c.ends_at) : "",
    maxRedemptions: c.max_redemptions == null ? "" : String(c.max_redemptions),
    perDoctorLimit: c.per_doctor_limit == null ? "" : String(c.per_doctor_limit),
    newDoctorsOnly: c.new_doctors_only, banner: c.banner_text ?? "",
  };
}

const isWhole = (s: string) => /^\d+$/.test(s.trim());

export function validateCampaignForm(f: CampaignForm): { errors: CampaignErrors } | { data: CampaignInput } {
  const errors: CampaignErrors = {};
  const name = f.name.trim();
  if (name.length < 1 || name.length > 80) errors.name = "Enter a name up to 80 characters.";

  const code = f.code.trim().toUpperCase();
  if (f.kind === "coupon" && !CODE_RE.test(code)) errors.code = "6 to 20 characters: A-Z, 0-9, _ or -.";

  const value = Number(f.value.trim());
  if (f.value.trim() === "" || !Number.isFinite(value) || value <= 0) errors.value = "Enter an amount greater than 0.";
  else if (f.discountType === "percent" && value > 100) errors.value = "A percentage can't be more than 100.";
  else if (f.discountType === "fixed" && value > 1_000_000) errors.value = "That amount is too large.";

  if (f.tiers.length === 0) errors.tiers = "Pick at least one plan.";
  if (f.periods.length === 0) errors.periods = "Pick at least one billing period.";

  const startIso = istLocalToIso(f.startsAt);
  if (!startIso) errors.startsAt = "Enter a start date and time.";
  let endIso: string | null = null;
  if (f.endsAt.trim() !== "") {
    endIso = istLocalToIso(f.endsAt);
    if (!endIso) errors.endsAt = "Enter a valid end date and time.";
    else if (startIso && Date.parse(endIso) <= Date.parse(startIso)) errors.endsAt = "The end must be after the start.";
  }

  let max: number | null = null;
  if (f.maxRedemptions.trim() !== "") {
    if (!isWhole(f.maxRedemptions) || Number(f.maxRedemptions) < 1 || Number(f.maxRedemptions) > 1_000_000) errors.maxRedemptions = "Whole number, 1 or more, or leave blank.";
    else max = Number(f.maxRedemptions);
  }
  let per: number | null = null;
  if (f.perDoctorLimit.trim() !== "") {
    if (!isWhole(f.perDoctorLimit) || Number(f.perDoctorLimit) < 1 || Number(f.perDoctorLimit) > 1000) errors.perDoctorLimit = "Whole number, 1 or more, or leave blank.";
    else per = Number(f.perDoctorLimit);
  }

  const banner = f.banner.trim();
  if (f.kind === "auto" && banner.length > 140) errors.banner = "Keep the banner to 140 characters.";

  if (Object.keys(errors).length > 0) return { errors };
  return {
    data: {
      name, kind: f.kind, code: f.kind === "coupon" ? code : null,
      discount_type: f.discountType, value,
      tiers: f.tiers, periods: f.periods,
      starts_at: startIso as string, ends_at: endIso,
      max_redemptions: max, per_doctor_limit: per,
      new_doctors_only: f.newDoctorsOnly,
      banner_text: f.kind === "auto" && banner ? banner : null,
      active: true,
    },
  };
}

const TIER_LABEL: Record<PlanTier, string> = { pro: "Pro", premium: "Premium" };

const istShort = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(new Date(iso));

export function formatDiscountValue(type: "percent" | "fixed", value: number): string {
  const n = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
  return type === "percent" ? `${n}%` : `₹${Number(n).toLocaleString("en-IN")}`;
}

export function describeTiers(tiers: PlanTier[]): string {
  const t = (["pro", "premium"] as PlanTier[]).filter((x) => tiers.includes(x)).map((x) => TIER_LABEL[x]);
  return t.length === 2 ? "Pro and Premium" : t.join("") || "no plan";
}

export function describePeriods(periods: BillingPeriod[]): string {
  const hasM = periods.includes("monthly");
  const hasA = periods.includes("annual");
  return hasM && hasA ? "monthly and annual" : hasM ? "monthly" : hasA ? "annual" : "no period";
}

/** "20% off Pro monthly and annual until 31 Jan" */
export function campaignPreview(c: Pick<CampaignInput, "discount_type" | "value" | "tiers" | "periods" | "ends_at">): string {
  const base = `${formatDiscountValue(c.discount_type, c.value)} off ${describeTiers(c.tiers)} ${describePeriods(c.periods)}`;
  return c.ends_at ? `${base} until ${istShort(c.ends_at)}` : base;
}

export function previewFromForm(f: CampaignForm): string | null {
  const v = Number(f.value.trim());
  if (!(v > 0) || f.tiers.length === 0 || f.periods.length === 0) return null;
  if (f.discountType === "percent" && v > 100) return null;
  return campaignPreview({
    discount_type: f.discountType, value: v, tiers: f.tiers, periods: f.periods,
    ends_at: f.endsAt ? istLocalToIso(f.endsAt) : null,
  });
}

// ---- programme settings (same limits as set_referral_discount_settings) ----
export const SETTING_LIMITS: Record<Exclude<ReferralDiscountSettingKey, "referral_enabled">, { min: number; max: number; label: string }> = {
  referral_reward_percent: { min: 1, max: 90, label: "Referrer reward percent" },
  referral_referee_percent: { min: 0, max: 50, label: "Invited doctor welcome percent" },
  referral_max_rewards_per_year: { min: 1, max: 100, label: "Max rewards per doctor per year" },
  referral_reward_expiry_days: { min: 7, max: 1095, label: "Reward expiry (days)" },
  referral_claim_window_days: { min: 1, max: 365, label: "Claim window (days)" },
  discount_max_percent: { min: 1, max: 100, label: "Maximum discount percent" },
  discount_min_charge: { min: 1, max: 100000, label: "Minimum charge (₹)" },
};

export function validateSettingInput(key: keyof typeof SETTING_LIMITS, raw: string): string | null {
  const lim = SETTING_LIMITS[key];
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return `Enter a whole number between ${lim.min} and ${lim.max}.`;
  const n = Number(s);
  return n < lim.min || n > lim.max ? `Enter a whole number between ${lim.min} and ${lim.max}.` : null;
}

export const REJECT_REASON_TEXT: Record<string, string> = {
  program_off: "Programme was off when the referred doctor paid",
  cap_reached: "Referrer reached the yearly reward limit",
  referrer_suspended: "Referrer's account was cancelled",
  referrer_missing: "Referrer no longer exists",
  qualifying_payment_refunded: "The referred doctor's payment was refunded",
};

export function rejectReasonText(reason: string | null): string {
  if (!reason) return "";
  return REJECT_REASON_TEXT[reason] ?? reason.replace(/_/g, " ");
}
