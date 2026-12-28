import { useCallback, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "./useProfile";
import { useFeatureAccess } from "./useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import { createKeyedStore } from "@/lib/sharedStore";

type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };
type ErxState = { enabled: boolean; loading: boolean };

const INITIAL: ErxState = { enabled: false, loading: true };
const NONE: ErxState = { enabled: false, loading: false };

// ONE clinic_erx_enabled fetch per clinic, however many components read the hook.
// Any error means "off": smart prescribing must never appear by accident.
const erxStore = createKeyedStore<ErxState>({
  initial: INITIAL,
  load: async (doctorId, { set }) => {
    try {
      // types.ts lags new RPCs, so the call is cast.
      const { data, error } = await (supabase as unknown as UntypedRpc).rpc("clinic_erx_enabled", { _doctor_id: doctorId });
      set({ enabled: !error && data === true, loading: false });
    } catch {
      set({ enabled: false, loading: false });
    }
  },
  open: () => () => {},
});

/** Smart prescribing is on only when the clinic has the feature AND the platform/pilot switch is on. */
export function useErxAccess(): { enabled: boolean; loading: boolean } {
  const { profile } = useProfile();
  const { hasFeature, loading: featureLoading } = useFeatureAccess();
  const key = profile?.id ?? null;

  const subscribe = useCallback((cb: () => void) => (key ? erxStore.subscribe(key, cb) : () => {}), [key]);
  const getSnapshot = useCallback(() => (key ? erxStore.get(key) : NONE), [key]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const hasFeat = hasFeature(FEATURE_KEYS.ERX_SMART);
  return {
    enabled: !!key && hasFeat && state.enabled,
    loading: !!key && (featureLoading || state.loading),
  };
}
