import type { MrCommissionRates } from "@/hooks/useMrEarnings";
import { useMrRates } from "@/hooks/useMrRates";
import { doctorDiscountText } from "@/lib/mrDiscountApi";

const months = (from: number, to: number) => (from === to ? `Month ${from}` : `Months ${from}–${to}`);

// Hidden until a rates source exists. Everything shown is built from the rates passed in, never from literals.
const CommissionRatesCard = ({ rates }: { rates: MrCommissionRates | null }) => {
  const { discount } = useMrRates();
  if (!rates) return null;
  const off = doctorDiscountText(discount);
  const rows = [{ label: months(1, rates.tier1Cycles), percent: rates.tier1Percent }];
  if (rates.maxCycles > rates.tier1Cycles) {
    rows.push({ label: months(rates.tier1Cycles + 1, rates.maxCycles), percent: rates.tier2Percent });
  }
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
      <h2 className="font-heading text-lg font-bold text-[#0D1B6E]">Your commission</h2>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center justify-between rounded-lg bg-[#F0F7FF] px-3 py-3">
            <span className="text-sm text-slate-700">{r.label}</span>
            <span className="font-heading text-xl font-bold text-[#1565C0]">{r.percent}%</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-slate-600">On each paid month of a doctor you referred.</p>
      {off && <p className="mt-1 text-xs text-slate-600">Your doctors get {off}. Your commission is on what they actually pay.</p>}
    </div>
  );
};

export default CommissionRatesCard;
