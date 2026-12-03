import { usePlatformSettings } from "./usePlatformSettings";

export const FALLBACK_PLAN_PRICES = { pro: 1499, premium: 3999, free: 0 } as const;
export const FALLBACK_ANNUAL_PLAN_PRICES = { pro: 18000, premium: 25000, free: 0 } as const;

export interface PlanPrices {
  proPrice: number;
  premiumPrice: number;
  /** Platform-wide annual price (12 months, paid once). */
  proAnnualPrice: number;
  premiumAnnualPrice: number;
  loading: boolean;
}

/**
 * Reads the current platform-wide default plan prices from `platform_settings`.
 * Falls back to the legacy hardcoded values (1499 / 3999) while loading or if
 * the keys haven't been seeded yet — so the UI is never blank.
 *
 * Custom per-doctor overrides (`custom_plan_price` on `profiles`) are NOT
 * handled here — this hook only returns the global defaults.
 */
export function usePlanPrices(): PlanPrices {
  const { settings, loading } = usePlatformSettings();

  const proPrice =
    settings.pro_default_price != null
      ? Number(settings.pro_default_price)
      : FALLBACK_PLAN_PRICES.pro;

  const premiumPrice =
    settings.premium_default_price != null
      ? Number(settings.premium_default_price)
      : FALLBACK_PLAN_PRICES.premium;

  const positive = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);
  const proAnnualPrice = positive(settings.pro_annual_price, FALLBACK_ANNUAL_PLAN_PRICES.pro);
  const premiumAnnualPrice = positive(settings.premium_annual_price, FALLBACK_ANNUAL_PLAN_PRICES.premium);

  return { proPrice, premiumPrice, proAnnualPrice, premiumAnnualPrice, loading };
}

/** Annual prices as a Record keyed like DEFAULT_ANNUAL_PLAN_PRICES. */
export function annualPricesToRecord(prices: Pick<PlanPrices, "proAnnualPrice" | "premiumAnnualPrice">): Record<string, number> {
  return { free: 0, pro: prices.proAnnualPrice, premium: prices.premiumAnnualPrice };
}

/** Convenience: build a Record<string, number> compatible with DEFAULT_PLAN_PRICES. */
export function planPricesToRecord(prices: Pick<PlanPrices, "proPrice" | "premiumPrice">): Record<string, number> {
  return { free: 0, pro: prices.proPrice, premium: prices.premiumPrice };
}
