// Onboarding side of the MR referral: ONE field accepts an MR code or another doctor's referral code, and the
// database (apply_referral_code) decides which. Kept apart from lib/referralsDiscounts (the doctor-to-doctor feature).
// The generated supabase types do not know these functions until they are regenerated, so the calls go through one
// untyped door here.
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args) as Promise<{ data: any; error: { message: string } | null }>;

export type ApplyReferralCodeFailure =
  | "NOT_AUTHORIZED" | "NOT_A_DOCTOR" | "ALREADY_APPLIED" | "RATE_LIMITED" | "INVALID_CODE" | "ONBOARDING_DONE"
  // from the doctor referral claim
  | "ALREADY_REFERRED" | "PROGRAM_OFF" | "CLAIM_WINDOW_PASSED" | "ALREADY_PAID";

export interface ApplyReferralCodeResult {
  ok: boolean;
  kind?: "mr" | "doctor";
  code?: ApplyReferralCodeFailure;
  welcome_percent?: number | null;
}

/** Looks like an MR code (MR + 6 characters of the no-confusion alphabet). Only decides whether to show the note. */
export const looksLikeMrCode = (code: string): boolean => /^MR[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$/.test(code.trim().toUpperCase());

export async function applyReferralCode(code: string): Promise<ApplyReferralCodeResult> {
  const { data, error } = await rpc("apply_referral_code", { _code: code });
  if (error) throw new Error(error.message);
  return data as ApplyReferralCodeResult;
}

/** The MR code this doctor is already linked to, or null. */
export async function getMyMrLink(): Promise<string | null> {
  const { data, error } = await rpc("get_my_mr_link");
  if (error) throw new Error(error.message);
  return typeof data === "string" && data ? data : null;
}

export function applyReferralMessage(code?: ApplyReferralCodeFailure): string {
  switch (code) {
    case "ALREADY_APPLIED":
    case "ALREADY_REFERRED": return "A referral code is already applied.";
    case "RATE_LIMITED": return "Too many attempts. Please try again later.";
    case "ONBOARDING_DONE": return "An MR code can only be added while you set up your clinic.";
    case "PROGRAM_OFF": return "The referral programme isn't running right now.";
    case "CLAIM_WINDOW_PASSED": return "Referral codes can only be added soon after signing up.";
    case "ALREADY_PAID": return "Referral codes can't be added after a paid plan.";
    default: return "This code is not valid.";
  }
}

export const MR_VISIBILITY_NOTE = "Your MR will be able to see your name, clinic, city and phone number to help you get started.";
