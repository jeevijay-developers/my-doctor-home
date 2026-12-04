import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "./useProfile";
import type { FeatureKey } from "@/lib/features";
import { createKeyedStore } from "@/lib/sharedStore";

export type FeatureAccessRow = {
  feature_key: string;
  label: string;
  description: string;
  default_min_tier: string;
  included_by_plan: boolean;
  override_enabled: boolean | null;
  override_granted_by: string | null;
  override_granted_at: string | null;
  override_reason: string | null;
  override_expires_at: string | null;
  override_active: boolean;
  effective_enabled: boolean;
  source?: "override" | "custom_plan" | "plan";
  custom_plan_effect?: "added" | "removed" | null;
  is_requestable?: boolean;
};

type FeatureState = { rows: FeatureAccessRow[]; loading: boolean };

const FEATURE_INITIAL: FeatureState = { rows: [], loading: true };
const FEATURE_NONE: FeatureState = { rows: [], loading: false };

// ONE fetch and ONE realtime channel per clinic for every component that reads this hook
// (sidebar, pages, pharmacy screens). Works with no provider mounted.
const featureStore = createKeyedStore<FeatureState>({
  initial: FEATURE_INITIAL,
  load: async (doctorId, { get, set }) => {
    const { data, error } = await supabase.rpc("get_doctor_feature_access", { _doctor_id: doctorId });
    // A transient failure (network blip, token refresh) must not lock every
    // feature: keep what we already knew instead of replacing it with [].
    set({ rows: error ? get().rows : ((data as FeatureAccessRow[]) || []), loading: false });
  },
  open: (doctorId, refetch) => {
    const channel = supabase
      .channel(`feature-overrides-${doctorId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "doctor_feature_overrides", filter: `doctor_id=eq.${doctorId}` },
        () => refetch()
      )
      // An approved/cancelled/expired custom plan changes effective access too.
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "doctor_custom_plans", filter: `doctor_id=eq.${doctorId}` },
        () => refetch()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  },
});

// Doctor/staff-side entitlement check — layers Superadmin per-doctor
// overrides (doctor_feature_overrides) on top of the plan default in one
// bulk RPC call, and re-fetches on any override change via realtime so a
// newly-unlocked feature becomes usable without a re-login.
export function useFeatureAccess() {
  const { profile } = useProfile();
  const key = profile?.id ?? null;

  const subscribe = useCallback((cb: () => void) => (key ? featureStore.subscribe(key, cb) : () => {}), [key]);
  const getSnapshot = useCallback(() => (key ? featureStore.get(key) : FEATURE_NONE), [key]);
  const { rows, loading } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // Refetch when the plan itself changes (tier switch, activation, expiry),
  // not only on override / custom-plan row changes.
  const planSig = `${profile?.plan_tier}|${profile?.plan_status}|${profile?.plan_end}`;
  useEffect(() => {
    if (key) featureStore.touch(key, planSig);
  }, [key, planSig]);

  const refetch = useCallback(() => (key ? featureStore.refetch(key) : Promise.resolve()), [key]);

  const hasFeature = useCallback((k: FeatureKey) => rows.find((r) => r.feature_key === k)?.effective_enabled ?? false, [rows]);

  // Why a feature is off (override / custom plan / plain plan), so the UI can
  // say "contact support" instead of selling an upgrade that won't help.
  const sourceOf = useCallback((k: FeatureKey) => rows.find((r) => r.feature_key === k)?.source, [rows]);

  return { rows, hasFeature, sourceOf, loading, refetch };
}
