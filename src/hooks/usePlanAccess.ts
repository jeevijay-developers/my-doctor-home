import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "./useProfile";
import { createKeyedStore } from "@/lib/sharedStore";

export interface PlanAccess {
  isPremium: boolean;
  appointmentsUsed: number;
  /** The doctor's effective monthly limit; 0 when unlimited. */
  appointmentsCap: number;
  /** Premium, trial, or a custom plan with unlimited appointments. */
  appointmentsUnlimited?: boolean;
  /** The platform's standard Pro limit, whatever custom plan applies (for the plan cards). */
  standardCap?: number;
  nearCap: boolean;
  loading: boolean;
}

const NEAR_CAP_THRESHOLD = 0.9;

const PLAN_INITIAL: PlanAccess = {
  isPremium: false,
  appointmentsUsed: 0,
  appointmentsCap: 0,
  appointmentsUnlimited: false,
  standardCap: 0,
  nearCap: false,
  loading: true,
};
const PLAN_NONE: PlanAccess = { ...PLAN_INITIAL, loading: false };

// ONE usage fetch per clinic for every component that reads this hook (header chip, plan card,
// checkout dialogs, ...). No realtime channel of its own; it re-reads when the doctor returns to
// the tab (at most every 30 s) and when the custom plan changes. Works with no provider mounted.
const planStore = createKeyedStore<PlanAccess>({
  initial: PLAN_INITIAL,
  load: async (doctorId, { get, set }) => {
    const { data, error } = await supabase.rpc("get_appointment_cap_usage", { _doctor_id: doctorId });
    if (error) {
      // Keep the previous answer rather than silently downgrading to "not premium".
      set({ ...get(), loading: false });
      return;
    }
    // get_appointment_cap_usage gained columns after types.ts was generated.
    const row = (data as any)?.[0] as
      | { is_premium?: boolean; appointments_used?: number; appointments_cap?: number; appointments_unlimited?: boolean; standard_cap?: number }
      | undefined;
    const isPremium = row?.is_premium ?? false;
    const appointmentsUsed = row?.appointments_used ?? 0;
    const appointmentsCap = row?.appointments_cap ?? 0;
    const appointmentsUnlimited = row?.appointments_unlimited ?? isPremium;
    const standardCap = row?.standard_cap ?? 0;
    const nearCap = !isPremium && !appointmentsUnlimited && appointmentsCap > 0 && appointmentsUsed / appointmentsCap >= NEAR_CAP_THRESHOLD;
    const next: PlanAccess = { isPremium, appointmentsUsed, appointmentsCap, appointmentsUnlimited, standardCap, nearCap, loading: false };
    const prev = get();
    // Same answer: keep the old object so nothing that reads this hook re-renders for nothing.
    set((Object.keys(next) as (keyof PlanAccess)[]).every((k) => prev[k] === next[k]) ? prev : next);
  },
  open: (_doctorId, refetch) => {
    let last = Date.now();
    // Returning to the tab: at most once every 30 seconds, however many components use this hook.
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      refetch();
    };
    // The custom plan changed (approved, edited, ended): re-read right away.
    const onPlanChanged = () => { last = Date.now(); refetch(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("doctylia:custom-plan-changed", onPlanChanged);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("doctylia:custom-plan-changed", onPlanChanged);
    };
  },
});

export function usePlanAccess(): PlanAccess {
  const { profile } = useProfile();
  const key = profile?.id ?? null;

  const subscribe = useCallback((cb: () => void) => (key ? planStore.subscribe(key, cb) : () => {}), [key]);
  const getSnapshot = useCallback(() => (key ? planStore.get(key) : PLAN_NONE), [key]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // plan_tier / plan_status / plan_end are included so a tier change (self-service upgrade,
  // or any other update to the doctor's own profile) re-fetches premium
  // status immediately — profile?.id alone doesn't change on a tier flip,
  // so without this, isPremium stayed stale until a full page reload.
  const planSig = `${profile?.plan_tier}|${profile?.plan_status}|${profile?.plan_end}`;
  useEffect(() => {
    if (key) planStore.touch(key, planSig);
  }, [key, planSig]);

  return state;
}
