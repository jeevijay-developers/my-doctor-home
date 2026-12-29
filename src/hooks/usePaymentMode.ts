import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export type PaymentMode = "mock" | "easebuzz" | "unavailable";
export type GatewayEnv = "test" | "prod";

const CACHE_TTL_MS = 60_000;
type ModeInfo = { mode: PaymentMode; gatewayEnv: GatewayEnv | null };
let cachedMode: { value: ModeInfo; expiresAt: number } | null = null;
let inFlightPromise: Promise<ModeInfo | null> | null = null;

/**
 * Whether online payments work right now: "easebuzz" = the Easebuzz gateway (gatewayEnv "test" on
 * test keys, where no real money moves), "mock" = automatic test payments (PAYMENT_MODE=mock),
 * "unavailable" = payments are off and every payment is refused. null while it is being read.
 * isTest is true whenever a payment would not move real money (mock, or Easebuzz test keys).
 */
export const usePaymentMode = () => {
  const [info, setInfo] = useState<ModeInfo | null>(() =>
    cachedMode && cachedMode.expiresAt > Date.now() ? cachedMode.value : null
  );

  useEffect(() => {
    let cancelled = false;
    if (cachedMode && cachedMode.expiresAt > Date.now()) {
      setInfo(cachedMode.value);
      return;
    }

    if (!inFlightPromise) {
      try {
        const res = supabase?.functions?.invoke?.("get-payment-mode");
        if (res && typeof res.then === "function") {
          inFlightPromise = Promise.resolve(res)
            .then(({ data }: any) => {
              const mode: PaymentMode | null =
                data?.mode === "mock" ? "mock" : data?.mode === "easebuzz" ? "easebuzz" : data?.mode === "unavailable" ? "unavailable" : null;
              const resolved: ModeInfo | null = mode
                ? { mode, gatewayEnv: mode === "easebuzz" ? (data?.gateway_env === "prod" ? "prod" : "test") : null }
                : null;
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
        if (!cancelled && resolved) setInfo(resolved);
      });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  const mode = info?.mode ?? null;
  return {
    mode,
    isMock: mode === "mock",
    isEasebuzz: mode === "easebuzz",
    gatewayEnv: info?.gatewayEnv ?? null,
    isTest: mode === "mock" || (mode === "easebuzz" && info?.gatewayEnv !== "prod"),
    unavailable: mode === "unavailable",
  };
};
