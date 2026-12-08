// Typed wrappers for the referral + discount RPCs (migration 20261205130000_referrals_and_discounts.sql).
// src/integrations/supabase/types.ts is auto-generated and does not know these functions until it is
// regenerated after the migration is applied, so the calls go through one untyped door here.
import { supabase } from "@/integrations/supabase/client";

export type PlanTier = "pro" | "premium";
export type BillingPeriod = "monthly" | "annual";

export type DiscountSource = "coupon" | "sale" | "referral" | "referral_welcome" | "mr_referral";

/** Why a typed coupon was not applied. 'ok' / 'better_offer' mean the code itself was valid. */
export type CouponStatus =
  | "ok" | "better_offer" | "invalid" | "not_started" | "expired" | "not_eligible"
  | "not_new" | "exhausted" | "used" | "no_effect" | "rate_limited";

export interface DiscountQuote {
  source: DiscountSource | null;
  amount_off: number;
  final_amount: number;
  campaign_id?: string;
  campaign_name?: string;
  reward_id?: string;
  percent?: number;
  coupon_status: CouponStatus | null;
  coupon_applied: boolean;
}

export interface MyReferrals {
  enabled: boolean;
  reward_percent: number;
  /** Welcome discount the invited doctor gets on their first plan payment (0 = off). */
  referee_percent: number;
  max_per_year: number;
  expiry_days: number;
  referrals: { name: string; status: "pending" | "qualified" | "rejected" | "void"; created_at: string; qualified_at: string | null }[];
  rewards: { id: string; percent: number; status: RewardStatus; expires_at: string; created_at: string; kind: "referrer" | "referee" }[];
}

export type RewardStatus = "available" | "reserved" | "used" | "void" | "owed_back" | "settled";

export type ClaimReferralCode =
  | "NOT_AUTHORIZED" | "NOT_A_DOCTOR" | "ALREADY_REFERRED" | "PROGRAM_OFF" | "RATE_LIMITED"
  | "CLAIM_WINDOW_PASSED" | "ALREADY_PAID" | "INVALID_CODE";

export interface ActiveSale {
  name: string;
  banner_text: string;
  discount_type: "percent" | "fixed";
  value: number;
  tiers: PlanTier[];
  periods: BillingPeriod[];
  ends_at: string | null;
}

export interface DiscountCampaign {
  id: string;
  name: string;
  kind: "coupon" | "auto";
  code: string | null;
  discount_type: "percent" | "fixed";
  value: number;
  tiers: PlanTier[];
  periods: BillingPeriod[];
  starts_at: string;
  ends_at: string | null;
  max_redemptions: number | null;
  per_doctor_limit: number | null;
  new_doctors_only: boolean;
  banner_text: string | null;
  active: boolean;
  created_at: string;
}

export type CampaignInput = Omit<DiscountCampaign, "id" | "created_at">;

export interface SAReferralRow {
  id: string;
  status: "pending" | "qualified" | "rejected" | "void";
  reject_reason: string | null;
  created_at: string;
  qualified_at: string | null;
  referrer_id: string;
  referrer_name: string | null;
  referred_id: string;
  referred_name: string | null;
  reward: { id: string; percent: number; status: RewardStatus; expires_at: string } | null;
  /** The invited doctor's own welcome discount, if the programme gave one. */
  welcome: { id: string; percent: number; status: RewardStatus; expires_at: string } | null;
}

export interface SARedemptions {
  counts: Record<string, { used: number; off: number }>;
  rows: { id: string; campaign_id: string; doctor_name: string | null; amount_off: number; status: string; created_at: string }[];
}

export type ReferralDiscountSettingKey =
  | "referral_enabled" | "referral_reward_percent" | "referral_referee_percent" | "referral_max_rewards_per_year"
  | "referral_reward_expiry_days" | "referral_claim_window_days"
  | "discount_max_percent" | "discount_min_charge";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args) as Promise<{ data: any; error: { message: string } | null }>;

async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ---- doctor ----
export const getDiscountQuote = (p: { tier: PlanTier; period: BillingPeriod; list: number; code?: string | null }) =>
  call<DiscountQuote>("get_discount_quote", { _tier: p.tier, _period: p.period, _list: p.list, _code: p.code ?? null });
export const getMyReferralCode = () => call<string>("get_my_referral_code");
export const claimReferral = (code: string) => call<{ ok: boolean; code?: ClaimReferralCode; welcome_percent?: number | null }>("claim_referral", { _code: code });
export const getMyReferrals = () => call<MyReferrals>("get_my_referrals");
export const getActiveSale = () => call<ActiveSale | null>("get_active_sale");

// ---- superadmin ----
export const setReferralDiscountSettings = (changes: Partial<Record<ReferralDiscountSettingKey, number | boolean>>) =>
  call<void>("set_referral_discount_settings", { _changes: changes });
export const upsertDiscountCampaign = (id: string | null, data: Partial<CampaignInput>) =>
  call<string>("upsert_discount_campaign", { _id: id, _data: data });
export const setDiscountCampaignActive = (id: string, active: boolean) =>
  call<void>("set_discount_campaign_active", { _id: id, _active: active });
export const saListReferrals = () => call<{ referrals: SAReferralRow[] }>("sa_list_referrals");
export const saVoidReferralReward = (id: string, reason?: string) =>
  call<void>("sa_void_referral_reward", { _reward_id: id, _reason: reason ?? null });
export const saResolveOwedBack = (id: string, note?: string) =>
  call<void>("sa_resolve_owed_back", { _reward_id: id, _note: note ?? null });
export const saListRedemptions = (campaignId?: string | null) =>
  call<SARedemptions>("sa_list_redemptions", { _campaign: campaignId ?? null });

/** Error codes raised by the RPCs/edge function arrive as the message text; map to friendly copy. */
export function discountErrorMessage(codeOrMessage: string): string {
  const m = codeOrMessage || "";
  const table: [string, string][] = [
    ["COUPON_INVALID", "That code isn't valid."],
    ["COUPON_NOT_STARTED", "That offer hasn't started yet."],
    ["COUPON_EXPIRED", "That offer has expired."],
    ["COUPON_NOT_ELIGIBLE", "That code doesn't apply to this plan or billing period."],
    ["COUPON_NOT_NEW", "That code is for first-time subscribers only."],
    ["COUPON_EXHAUSTED", "That offer has reached its limit."],
    ["COUPON_USED", "You have already used that code."],
    ["COUPON_NO_EFFECT", "That code gives no discount on this plan."],
    ["COUPON_RATE_LIMITED", "Too many wrong codes. Please try again in 15 minutes."],
    ["COUPON_NOT_ALLOWED", "Codes can't be used with a custom plan price."],
    ["CODE_TAKEN", "That coupon code already exists."],
    ["CODE_REQUIRED", "A coupon needs a code."],
    ["INVALID_CAMPAIGN", "Some of the campaign details are not valid."],
    ["INVALID_VALUE", "One of the values is out of range."],
    ["FORBIDDEN", "You don't have permission to do that."],
    ["NOT_FOUND", "That item no longer exists."],
    ["REWARD_NOT_VOIDABLE", "This reward can't be voided any more."],
  ];
  for (const [k, v] of table) if (m.includes(k)) return v;
  return "Something went wrong. Please try again.";
}

export function claimReferralMessage(code?: ClaimReferralCode): string {
  switch (code) {
    case "ALREADY_REFERRED": return "A referral code is already linked to your account.";
    case "PROGRAM_OFF": return "The referral programme isn't running right now.";
    case "RATE_LIMITED": return "Too many attempts. Please try again later.";
    case "CLAIM_WINDOW_PASSED": return "Referral codes can only be added soon after signing up.";
    case "ALREADY_PAID": return "Referral codes can't be added after a paid plan.";
    default: return "That referral code isn't valid.";
  }
}
