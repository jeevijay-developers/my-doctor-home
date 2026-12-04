import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "./useProfile";
import { isCustomPlanActive, type CustomPlan, type PlanRequest } from "@/lib/customPlan";
import type { SocialMarketing } from "@/lib/socialMarketing";
import { createKeyedStore } from "@/lib/sharedStore";

type CustomPlanState = {
  rawPlan: CustomPlan | null;
  requests: PlanRequest[];
  // The social media marketing add-on. RLS only returns it while it is active on a live plan.
  socialMarketing: SocialMarketing | null;
  loading: boolean;
};

const CP_INITIAL: CustomPlanState = { rawPlan: null, requests: [], socialMarketing: null, loading: true };
// No clinic known yet: nothing is loaded (and, as before, "loading" stays true).
const CP_NONE: CustomPlanState = CP_INITIAL;

// Store key: "<clinic id>|<1 when the login is staff>" (staff cannot read plan_requests).
const cpKey = (id: string, isStaff: boolean) => `${id}|${isStaff ? 1 : 0}`;
const splitKey = (key: string) => {
  const i = key.lastIndexOf("|");
  return { id: key.slice(0, i), isStaff: key.slice(i + 1) === "1" };
};

// ONE fetch and ONE realtime channel per clinic for every component that reads this hook (every
// checkout dialog, plan cards, ...). Works with no provider mounted.
const customPlanStore = createKeyedStore<CustomPlanState>({
  initial: CP_INITIAL,
  load: async (key, { get, set }) => {
    const { id, isStaff } = splitKey(key);
    const [planRes, reqRes, smRes] = await Promise.all([
      supabase.from("doctor_custom_plans" as any).select("*").eq("doctor_id", id).maybeSingle(),
      isStaff
        ? Promise.resolve({ data: [] as any[] })
        : supabase.from("plan_requests" as any).select("*").eq("doctor_id", id).order("created_at", { ascending: false }).limit(10),
      supabase.from("custom_plan_social_marketing" as any).select("*").eq("doctor_id", id).maybeSingle(),
    ]);
    const prev = get();
    // A failed query must not erase what we already know (it would hide an
    // active plan and show the standard price).
    set({
      rawPlan: !planRes.error ? ((planRes.data as unknown as CustomPlan | null) ?? null) : prev.rawPlan,
      requests: !(reqRes as any).error ? (((reqRes.data as unknown) as PlanRequest[]) ?? []) : prev.requests,
      socialMarketing: !smRes?.error ? ((smRes?.data as unknown as SocialMarketing | null) ?? null) : prev.socialMarketing,
      loading: false,
    });
  },
  open: (key, refetch) => {
    const { id } = splitKey(key);
    const channel = supabase
      .channel(`custom-plan-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "doctor_custom_plans", filter: `doctor_id=eq.${id}` }, () => {
        refetch();
        // The monthly limit comes from this plan: tell the usage meter (usePlanAccess) to re-read it.
        window.dispatchEvent(new Event("doctylia:custom-plan-changed"));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "plan_requests", filter: `doctor_id=eq.${id}` }, () => refetch())
      .on("postgres_changes", { event: "*", schema: "public", table: "custom_plan_social_marketing", filter: `doctor_id=eq.${id}` }, () => refetch())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  },
});

// Doctor-side view of the Custom Plan Requests feature: the live custom plan
// (if any) plus the latest requests. Re-fetches over realtime so an approval
// from Superadmin changes the doctor's cards immediately, without a reload.
// The tables aren't in the generated Supabase types yet, hence the casts
// (same approach as pending_plans in SettingsPage).
export function useCustomPlan() {
  const { profile, isStaff } = useProfile();
  const key = profile?.id ? cpKey(profile.id, isStaff) : null;

  const subscribe = useCallback((cb: () => void) => (key ? customPlanStore.subscribe(key, cb) : () => {}), [key]);
  const getSnapshot = useCallback(() => (key ? customPlanStore.get(key) : CP_NONE), [key]);
  const { rawPlan, requests, socialMarketing, loading } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // A tick that re-evaluates "active" when the plan's window opens or closes — realtime only
  // fires on row changes, so without this a plan that expires (or starts) while the page is
  // open would keep showing stale state.
  const [tick, setTick] = useState(0);

  const refetch = useCallback(() => (key ? customPlanStore.refetch(key) : Promise.resolve()), [key]);

  useEffect(() => {
    if (!rawPlan || rawPlan.status !== "active") return;
    const now = Date.now();
    const edges = [rawPlan.valid_from, rawPlan.valid_until]
      .filter((d): d is string => !!d)
      .map((d) => new Date(d).getTime())
      .filter((t) => t > now);
    if (edges.length === 0) return;
    // setTimeout overflows past ~24.8 days; re-check at that cap instead.
    const wait = Math.min(Math.min(...edges) - now + 500, 2_000_000_000);
    const t = setTimeout(() => {
      setTick((n) => n + 1);
      // Every reader has this timer: only the first one in the window actually fetches.
      if (key) void customPlanStore.refetch(key, { coalesceMs: 5000 });
    }, wait);
    return () => clearTimeout(t);
  }, [rawPlan, tick, key]);

  const customPlan = useMemo(() => (isCustomPlanActive(rawPlan) ? rawPlan : null), [rawPlan, tick]);

  const pendingRequest = requests.find((r) => r.status === "pending") ?? null;
  const latestDecided = requests.find((r) => r.status === "approved" || r.status === "rejected") ?? null;

  // Shown only while the record is active AND the custom plan is live (a draft is never promised to the doctor).
  const activeSocialMarketing = socialMarketing?.status === "active" && customPlan ? socialMarketing : null;

  return { customPlan, requests, pendingRequest, latestDecided, socialMarketing: activeSocialMarketing, loading, refetch };
}
