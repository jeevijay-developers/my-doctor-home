// Dispense state (none / partly / fully) for the prescriptions on screen, one call per page.
import { useCallback, useEffect, useState } from "react";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { fetchRxSummary, type RxSummary } from "@/lib/pharmacy/rxDispense";

export function useRxDispenseSummary(ids: string[]) {
  const { visible } = usePharmacyAccess();
  const [summary, setSummary] = useState<RxSummary>({});
  const key = ids.join(",");

  const refresh = useCallback(async () => {
    if (!visible || !key) { setSummary({}); return; }
    try {
      setSummary(await fetchRxSummary(key.split(",")));
    } catch {
      setSummary({}); // the chip is a convenience: no pharmacy rights or a network error just hides it
    }
  }, [visible, key]);

  useEffect(() => { void refresh(); }, [refresh]);
  return { summary, refresh };
}
