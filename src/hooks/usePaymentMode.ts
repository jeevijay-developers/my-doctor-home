import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export type PaymentMode = "mock" | "unavailable";

const CACHE_TTL_MS = 60_000;
let cachedMode: { value: PaymentMode; expiresAt: number } | null = null;
let inFlightPromise: Promise<PaymentMode | null> | null = null;

/**
 * Whether online payments work right now. There is no payment gateway: "mock" means test payments
 * are on (the server has PAYMENT_MODE=mock and approves payments automatically, no money moves);
 * "unavailable" means they are off and every payment is refused. null while it is being read.
 */
export const usePaymentMode = () => {
  const [mode, setMode] = useState<PaymentMode | null>(() =>
    cachedMode && cachedMode.expiresAt > Date.now() ? cachedMode.value : null
  );

  useEffect(() => {
    let cancelled = false;
    if (cachedMode && cachedMode.expiresAt > Date.now()) {
      setMode(cachedMode.value);
      return;
    }

    if (!inFlightPromise) {
      try {
        const res = supabase?.functions?.invoke?.("get-payment-mode");
        if (res && typeof res.then === "function") {
          inFlightPromise = Promise.resolve(res)
            .then(({ data }: any) => {
              const resolved: PaymentMode | null = data?.mode === "mock" ? "mock" : data?.mode === "unavailable" ? "unavailable" : null;
              if (resolved) cachedMode = { value: resolved, expiresAt: Date.now() + CACHE_TTL_MS };
              return resolved;
            })
            .catch(() => null)
            .finally(() => {
              inFlightPromise = null;
            });
        }
      } catch {
        inFlightPromise = null;
      }
    }

    if (inFlightPromise) {
      inFlightPromise.then((resolved) => {
        if (!cancelled && resolved) setMode(resolved);
      });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  return { mode, isMock: mode === "mock", unavailable: mode === "unavailable" };
};
