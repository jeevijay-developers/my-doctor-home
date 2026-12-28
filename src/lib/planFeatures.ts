import { DEFAULT_PLAN_PRICES } from "@/lib/planPrices";
import { isCustomPlanActive, FEATURE_BULLETS, type CustomPlan } from "@/lib/customPlan";
import { FEATURE_KEYS } from "@/lib/features";

export const TIER_LABELS: Record<string, string> = {
  free: "Pro",
  pro: "Pro",
  premium: "Premium",
};

export const TIER_TAGLINES: Record<"pro" | "premium", string> = {
  pro: "Perfect for solo doctors going digital",
  premium: "For growing practices that need everything",
};

export const TIER_PRICES: Record<string, number> = DEFAULT_PLAN_PRICES;

export function getDoctorTierPrice(
  tier: "pro" | "premium",
  profile?: { plan_tier?: string | null; custom_plan_price?: number | null } | null,
  defaultPrices: Record<string, number> = TIER_PRICES,
  customPlan?: CustomPlan | null,
): number {
  // An approved custom plan outranks the manual per-doctor price, but only for
  // its own base tier — same scoping rule as custom_plan_price below.
  if (isCustomPlanActive(customPlan) && customPlan.base_tier === tier) {
    return Number(customPlan.monthly_price);
  }
  if (!profile || profile.custom_plan_price == null) {
    return defaultPrices[tier] ?? 0;
  }
  const currentTier = profile.plan_tier || "pro";
  if (currentTier === tier || ((currentTier === "free" || currentTier === "trial") && tier === "pro")) {
    return Number(profile.custom_plan_price);
  }
  return defaultPrices[tier] ?? 0;
}

// Fallback shown when appointmentsCap is 0 — either usePlanAccess is still loading,
// or the viewing doctor is Premium (whose real cap is legitimately 0/inapplicable)
// but the Pro card still needs a real number to describe what Pro actually includes.
// Matches the live platform_settings.basic_appointment_cap default.
export const DEFAULT_APPOINTMENT_CAP = 300;

export function hasNoActivePlan(planStatus: string): boolean {
  return planStatus === "expired" || planStatus === "cancelled";
}

// The gated features each tier adds, by the keys of the `features` table. A feature's tier is its
// default_min_tier there (a test pins this list to the migrations). The label of each line is the
// one in FEATURE_BULLETS, so a custom plan that removes a feature removes exactly that line.
export const TIER_FEATURE_KEYS: Record<"pro" | "premium", string[]> = {
  pro: [FEATURE_KEYS.AI_BLOG_WRITER, FEATURE_KEYS.BILLING_INVOICES, FEATURE_KEYS.PHARMACY, FEATURE_KEYS.ERX_SMART],
  premium: [FEATURE_KEYS.ONLINE_CONSULTATION, FEATURE_KEYS.PATIENT_RECORDS, FEATURE_KEYS.STAFF_MANAGEMENT],
};

// Not gated by plan: every doctor on Pro, Premium or the trial has these.
export const COMMON_FEATURES = {
  website: "Your branded website",
  booking: "Patients book clinic visits online",
  queue: "Dashboard, live queue & prescriptions",
  patientImport: "Patient list with CSV import",
} as const;

const bullet = (key: string) => FEATURE_BULLETS[key] ?? key;

// Multiple doctors is part of Premium at no extra cost (owner decision 2026-12-03). It is not in
// TIER_FEATURE_KEYS/FEATURE_BULLETS because a custom plan can never add or remove it. The clinic
// limit is the platform setting `doctor_seat_max`; copy names it only when a caller has the real number.
export const multiDoctorBullet = (maxDoctors?: number | null): string =>
  maxDoctors != null && maxDoctors > 1
    ? `Add up to ${maxDoctors} doctors at no extra cost`
    : "Multiple doctors in one clinic, no extra cost";

export function getTierFeatures(tier: "pro" | "premium", cap: number, maxDoctors?: number | null): string[] {
  if (tier === "premium") {
    return [
      `All features included in ${TIER_LABELS.pro} plan`,
      "Unlimited appointments",
      ...TIER_FEATURE_KEYS.premium.map(bullet),
      multiDoctorBullet(maxDoctors),
    ];
  }
  return [
    COMMON_FEATURES.website,
    COMMON_FEATURES.booking,
    `Up to ${cap} appointments/month`,
    COMMON_FEATURES.queue,
    COMMON_FEATURES.patientImport,
    ...TIER_FEATURE_KEYS.pro.map(bullet),
  ];
}

export type ComparisonRow = { label: string; pro: boolean | string; premium: boolean | string; custom: boolean | string };

// The /pricing comparison table, built from the same facts as the cards above.
export function getPlanComparison(cap: number, maxDoctors?: number | null): { group: string; rows: ComparisonRow[] }[] {
  const both = (label: string): ComparisonRow => ({ label, pro: true, premium: true, custom: true });
  const gated = (key: string, tier: "pro" | "premium"): ComparisonRow => ({
    label: bullet(key),
    pro: tier === "pro",
    premium: true,
    custom: tier === "pro" ? true : "Per plan",
  });
  return [
    {
      group: "Website & Appointments",
      rows: [
        both(COMMON_FEATURES.website),
        both(COMMON_FEATURES.booking),
        { label: "Monthly appointments", pro: `Up to ${cap}`, premium: "Unlimited", custom: "Set per plan" },
        both(COMMON_FEATURES.queue),
      ],
    },
    {
      group: "Clinical Workflow",
      rows: [
        both(COMMON_FEATURES.patientImport),
        gated(FEATURE_KEYS.AI_BLOG_WRITER, "pro"),
        gated(FEATURE_KEYS.ONLINE_CONSULTATION, "premium"),
        gated(FEATURE_KEYS.PATIENT_RECORDS, "premium"),
        gated(FEATURE_KEYS.PHARMACY, "pro"),
        gated(FEATURE_KEYS.ERX_SMART, "pro"),
      ],
    },
    {
      group: "Billing & Team",
      rows: [
        gated(FEATURE_KEYS.BILLING_INVOICES, "pro"),
        gated(FEATURE_KEYS.STAFF_MANAGEMENT, "premium"),
        {
          label: "Multiple doctors",
          pro: "1 doctor",
          premium: maxDoctors != null && maxDoctors > 1 ? `Up to ${maxDoctors}, no extra cost` : "Included, no extra cost",
          custom: "Per plan",
        },
      ],
    },
  ];
}

export type CardState = { badge: string; isCurrent: boolean; showCta: boolean; ctaLabel?: string };

export function getSubscriptionCardStates(
  planStatus: string,
  planTier: string,
  isPremium: boolean
): { basic: CardState; premium: CardState } {
  // 'cancelled' is how Superadmin suspends an account: nothing here can be bought
  // until support lifts it (checkout refuses suspended accounts too).
  if (planStatus === "cancelled") {
    return {
      basic: { badge: "Account suspended", isCurrent: false, showCta: false },
      premium: { badge: "", isCurrent: false, showCta: false },
    };
  }
  if (planStatus === "trial") {
    return {
      premium: { badge: "Included via your trial", isCurrent: true, showCta: true, ctaLabel: "Subscribe to Premium" },
      basic: { badge: "What you'll have after your trial ends", isCurrent: false, showCta: true, ctaLabel: "Subscribe to Pro" },
    };
  }
  if (isPremium) {
    return {
      premium: { badge: "Current Plan", isCurrent: true, showCta: true, ctaLabel: "Renew / Schedule" },
      basic: { badge: "Included in your plan", isCurrent: false, showCta: true, ctaLabel: "Switch to Pro (Schedule)" },
    };
  }
  if (planStatus === "active") {
    return {
      basic: { badge: "Current Plan", isCurrent: true, showCta: true, ctaLabel: "Renew / Schedule" },
      premium: { badge: "", isCurrent: false, showCta: true, ctaLabel: "Upgrade to Premium" },
    };
  }
  // expired
  return {
    basic: { badge: "Your access level", isCurrent: false, showCta: true, ctaLabel: "Reactivate" },
    premium: { badge: "", isCurrent: false, showCta: true, ctaLabel: "Reactivate" },
  };
}
