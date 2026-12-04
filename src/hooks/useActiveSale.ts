import { useQuery } from "@tanstack/react-query";
import { getActiveSale, type ActiveSale } from "@/lib/referralsDiscounts/api";

/** The running automatic sale with a banner, for anyone (anonymous visitors included). Never blocks the page. */
export function useActiveSale() {
  const { data } = useQuery<ActiveSale | null>({
    queryKey: ["active-sale"],
    queryFn: () => getActiveSale(),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return data ?? null;
}
