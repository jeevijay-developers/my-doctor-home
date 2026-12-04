// The ONE place the MR dashboard gets money figures from. Today there is no commission ledger wired to the
// browser, so it returns empty totals; Home and Money both read it, so connecting the ledger later means
// changing this file only. Nothing here (or in the components that render it) hard-codes a commission rate:
// rates arrive in `rates` once a rates function exists, and the rates card stays hidden while it is null.

export interface MrCommissionRates {
  tier1Cycles: number;
  tier1Percent: number;
  tier2Percent: number;
  maxCycles: number;
}

export interface MrCycleLine {
  cycleNo: number;
  baseAmount: number;
  /** the rate stored on that row, never recomputed */
  rate: number;
  commission: number;
  status: "paid" | "approved" | "pending" | "reversed" | "scheduled" | "upcoming";
}

export interface MrDoctorEarnings {
  doctorId: string;
  doctorName: string;
  plan: string;
  cyclesDone: number;
  maxCycles: number;
  lines: MrCycleLine[];
}

export interface MrEarnings {
  loading: boolean;
  summary: { earned: number; pending: number; reversed: number };
  doctors: MrDoctorEarnings[];
  rates: MrCommissionRates | null;
  totalEarned: number;
  /** earned in the current IST month / since joining; both 0 until the ledger is connected */
  monthEarned: number;
  lifetimeEarned: number;
}

const EMPTY: MrEarnings = {
  loading: false,
  summary: { earned: 0, pending: 0, reversed: 0 },
  doctors: [],
  rates: null,
  totalEarned: 0,
  monthEarned: 0,
  lifetimeEarned: 0,
};

/** @param month "YYYY-MM" (IST). Ignored until the ledger is connected. */
export function useMrEarnings(_month?: string): MrEarnings {
  return EMPTY;
}

export const formatInr = (n: number): string => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
