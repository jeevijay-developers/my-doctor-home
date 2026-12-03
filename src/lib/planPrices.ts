// Default plan prices (INR / month). Single source of truth for default pricing.
// Kept as a static fallback constant for code that can't read the DB (the live
// values come from platform_settings via usePlanPrices). Lives in lib/ — not in
// a superadmin component — so lib code never imports from UI.
export const DEFAULT_PLAN_PRICES: Record<string, number> = {
  free: 0,
  pro: 1499,
  premium: 3999,
};

// Annual plans (INR, paid once for 12 months). Static fallback for code that cannot read the DB;
// the live values are platform_settings pro_annual_price / premium_annual_price.
export const DEFAULT_ANNUAL_PLAN_PRICES: Record<string, number> = {
  free: 0,
  pro: 18000,
  premium: 25000,
};

export type BillingPeriod = "monthly" | "annual";

/** What an annual price saves against twelve monthly payments (never negative). */
export const annualSavings = (monthly: number, annual: number): { amount: number; percent: number } => {
  const yearOfMonthly = monthly * 12;
  if (!(monthly > 0) || !(annual > 0) || annual >= yearOfMonthly) return { amount: 0, percent: 0 };
  return { amount: Math.round(yearOfMonthly - annual), percent: Math.floor(((yearOfMonthly - annual) / yearOfMonthly) * 100) };
};

/** An annual price expressed per month (revenue reports compare plans on this basis). */
export const annualPerMonth = (annual: number): number => annual / 12;

export const getEffectivePlanPrice = (
  profile: { plan_tier?: string | null; custom_plan_price?: number | null },
  defaultPrices: Record<string, number> = DEFAULT_PLAN_PRICES,
) => {
  if (profile.custom_plan_price != null) return Number(profile.custom_plan_price);
  return defaultPrices[profile.plan_tier || "free"] ?? 0;
};
