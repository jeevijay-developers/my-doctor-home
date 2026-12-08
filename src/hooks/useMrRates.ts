import { useQuery } from "@tanstack/react-query";
import { getMrReferralDiscount, getMyCommissionRates } from "@/lib/mrDiscountApi";

// The MR's commission rates and the doctor discount, both straight from the database settings.
export function useMrRates() {
  const rates = useQuery({ queryKey: ["mr-commission-rates"], queryFn: getMyCommissionRates, staleTime: 60_000, retry: false });
  const discount = useQuery({ queryKey: ["mr-referral-discount"], queryFn: getMrReferralDiscount, staleTime: 60_000, retry: false });
  return { rates: rates.data ?? null, discount: discount.data ?? null };
}
