import type { DiscountQuote } from "./api";

/** The line shown next to a discount: 'Winter Sale', 'Coupon X', 'Referral reward 20%'. */
export function discountSourceLabel(q: Pick<DiscountQuote, "source" | "campaign_name" | "percent"> | null, code?: string | null): string {
  if (!q || !q.source) return "Discount";
  if (q.source === "referral_welcome") return q.percent ? `Welcome discount ${q.percent}%` : "Welcome discount";
  if (q.source === "mr_referral") return q.percent ? `MR referral discount ${q.percent}%` : "MR referral discount";
  if (q.source === "referral") return q.percent ? `Referral reward ${q.percent}%` : "Referral reward";
  if (q.source === "coupon") return code ? `Coupon ${code}` : q.campaign_name ? `Coupon ${q.campaign_name}` : "Coupon";
  return q.campaign_name || "Sale";
}

export type ReferralStatus = "pending" | "qualified" | "rejected" | "void";
export const REFERRAL_STATUS_LABEL: Record<ReferralStatus, string> = {
  pending: "Waiting for first payment",
  qualified: "Reward earned",
  rejected: "No reward",
  void: "Cancelled",
};

export type RewardStatusKey = "available" | "reserved" | "used" | "void" | "owed_back" | "settled";
export const REWARD_STATUS_LABEL: Record<RewardStatusKey, string> = {
  available: "Available",
  reserved: "In use on a pending payment",
  used: "Used",
  void: "Cancelled",
  owed_back: "Used (payment refunded)",
  settled: "Used",
};
