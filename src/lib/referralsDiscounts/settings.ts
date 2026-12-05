import { supabase } from "@/integrations/supabase/client";

export interface ReferralDiscountSettings {
  referral_enabled: boolean;
  referral_reward_percent: number;
  referral_referee_percent: number;
  referral_max_rewards_per_year: number;
  referral_reward_expiry_days: number;
  referral_claim_window_days: number;
  discount_max_percent: number;
  discount_min_charge: number;
}

export const SETTING_DEFAULTS: ReferralDiscountSettings = {
  referral_enabled: false,
  referral_reward_percent: 20,
  referral_referee_percent: 10,
  referral_max_rewards_per_year: 10,
  referral_reward_expiry_days: 365,
  referral_claim_window_days: 30,
  discount_max_percent: 60,
  discount_min_charge: 100,
};

const num = (v: unknown, fallback: number) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);

/** platform_settings is publicly readable; none of these keys is a secret. */
export async function loadReferralDiscountSettings(): Promise<ReferralDiscountSettings> {
  const { data, error } = await supabase.from("platform_settings").select("*");
  if (error) throw new Error(error.message);
  const map = Object.fromEntries(((data ?? []) as { key: string; value: unknown }[]).map((r) => [r.key, r.value]));
  const d = SETTING_DEFAULTS;
  return {
    referral_enabled: map.referral_enabled === true,
    referral_reward_percent: num(map.referral_reward_percent, d.referral_reward_percent),
    referral_referee_percent: num(map.referral_referee_percent, d.referral_referee_percent),
    referral_max_rewards_per_year: num(map.referral_max_rewards_per_year, d.referral_max_rewards_per_year),
    referral_reward_expiry_days: num(map.referral_reward_expiry_days, d.referral_reward_expiry_days),
    referral_claim_window_days: num(map.referral_claim_window_days, d.referral_claim_window_days),
    discount_max_percent: num(map.discount_max_percent, d.discount_max_percent),
    discount_min_charge: num(map.discount_min_charge, d.discount_min_charge),
  };
}
