// The ONE place the MR dashboard gets money figures from: the real commission ledger through
// get_my_commission_summary (see lib/mrCommissionApi.ts). Nothing here hard-codes a commission rate: rates come from
// get_my_commission_rates (useMrRates) and the rates card stays hidden while they are not available.
import { useQuery } from "@tanstack/react-query";
import { useMrRates } from "@/hooks/useMrRates";
import { getMyCommissionSummary, type MrSummaryDoctor, type MrTotals } from "@/lib/mrCommissionApi";

export interface MrCommissionRates {
  tier1Cycles: number;
  tier1Percent: number;
  tier2Percent: number;
  maxCycles: number;
}

export interface MrEarnings {
  loading: boolean;
  /** the money functions could not be reached (for example before the commission migration is applied) */
  unavailable: boolean;
  /** totals for the selected month (by due date, IST) */
  summary: MrTotals;
  /** every doctor who ever earned this MR something, with the selected month's figures */
  doctors: MrSummaryDoctor[];
  rates: MrCommissionRates | null;
  /** earned in the selected month / since joining */
  monthEarned: number;
  lifetimeEarned: number;
  lifetimePending: number;
}

const ZERO: MrTotals = { earned: 0, pending: 0, paid: 0, reversed: 0 };

/** @param month "YYYY-MM" (IST); omitted = the current month. */
export function useMrEarnings(month?: string): MrEarnings {
  const { rates } = useMrRates();
  const query = useQuery({
    queryKey: ["mr-commission-summary", month ?? "current"],
    queryFn: () => getMyCommissionSummary(month),
    staleTime: 30_000,
    retry: false,
  });
  const data = query.data;
  return {
    loading: query.isLoading,
    unavailable: query.isError,
    summary: data?.totals ?? ZERO,
    doctors: data?.doctors ?? [],
    rates,
    monthEarned: data?.totals.earned ?? 0,
    lifetimeEarned: data?.lifetime.earned ?? 0,
    lifetimePending: data?.lifetime.pending ?? 0,
  };
}

export const formatInr = (n: number): string => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
