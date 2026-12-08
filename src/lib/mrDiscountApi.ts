// MR referral discount + the MR's own commission rates, read from the database (nothing hard-coded here).
// The generated supabase types do not know these functions until they are regenerated, so the calls go through one
// untyped door, the same way lib/mrReferralApi.ts does it.
import { supabase } from "@/integrations/supabase/client";
import type { MrCommissionRates } from "@/hooks/useMrEarnings";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args) as Promise<{ data: any; error: { message: string } | null }>;

export interface MrReferralDiscount {
  /** % off plan payments for a doctor linked to an MR; 0 = switched off */
  percent: number;
  /** how many of the doctor's first real plan payments get it */
  payments: number;
}

export async function getMrReferralDiscount(): Promise<MrReferralDiscount | null> {
  const { data, error } = await rpc("get_mr_referral_discount");
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return { percent: Number(row.percent), payments: Number(row.payments) };
}

/** The signed-in MR's effective commission rates (global values or their own override). Null if unavailable. */
export async function getMyCommissionRates(): Promise<MrCommissionRates | null> {
  const { data, error } = await rpc("get_my_commission_rates");
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return {
    tier1Cycles: Number(row.tier1_cycles),
    tier1Percent: Number(row.tier1_percent),
    tier2Percent: Number(row.tier2_percent),
    maxCycles: Number(row.max_cycles),
  };
}

const monthsText = (from: number, to: number) => (from === to ? `month ${from}` : `months ${from}–${to}`);

/** "Your doctors get 5% off their first 5 plan payments" - built only from the settings passed in; "" when off. */
export function doctorDiscountText(d: MrReferralDiscount | null | undefined): string {
  if (!d || !(d.percent > 0) || !(d.payments > 0)) return "";
  return `${d.percent}% off their first ${d.payments === 1 ? "plan payment" : `${d.payments} plan payments`}`;
}

/** "Your doctors get X% off · You earn Y% (months 1–3) and Z% (months 4–5)", from settings only. */
export function mrTermsLine(rates: MrCommissionRates | null, d: MrReferralDiscount | null): string {
  const parts: string[] = [];
  const off = doctorDiscountText(d);
  if (off) parts.push(`Your doctors get ${off}`);
  if (rates) {
    let earn = `You earn ${rates.tier1Percent}% (${monthsText(1, rates.tier1Cycles)})`;
    if (rates.maxCycles > rates.tier1Cycles) earn += ` and ${rates.tier2Percent}% (${monthsText(rates.tier1Cycles + 1, rates.maxCycles)})`;
    parts.push(earn);
  }
  return parts.join(" · ");
}
