import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import { clearAdminCaches } from "@/lib/adminQuery";
import { ONBOARDING_COMPLETED_EVENT } from "@/lib/onboardingEvents";
import { parkGuardProfileRow } from "@/lib/guardProfileRow";
import PlanEndedWall from "@/components/admin/PlanEndedWall";
import { TrialStatusProvider, computeTrialAccess, graceEndsAtFrom, type TrialAccessLevel } from "@/contexts/TrialStatusContext";

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<any>(null);
  // "cancelled" (suspended) and "expired-beyond-grace" both render the same
  // hard-block wall below — the distinction only matters for its copy, kept
  // in blockReason so a suspended doctor doesn't see trial-expiry wording.
  const [accessLevel, setAccessLevel] = useState<TrialAccessLevel>("full");
  const [blockReason, setBlockReason] = useState<"cancelled" | "trial" | "plan" | "inactive">("trial");
  const [isStaff, setIsStaff] = useState(false);
  // A doctor who has not finished onboarding: never blocked (so /onboarding always opens, whatever their plan says)
  // and kept on /onboarding, because their free trial only starts when onboarding is complete.
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const { pathname } = useLocation();
  const [trialEnd, setTrialEnd] = useState<string | null>(null);
  const [planEnd, setPlanEnd] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    // Synchronous listener only — never await supabase calls inside this callback
    // (doing so deadlocks the auth client on refresh / token refresh events).
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => {
      if (_e === "SIGNED_OUT") clearAdminCaches();
      if (!mounted) return;
      setSession(s);
      setLoading(false);
      if (s?.user?.id) {
        // Defer the profile lookup so the auth callback returns immediately.
        setTimeout(async () => {
          // select("*") (same as ProfileProvider's first load) so that load can reuse this answer.
          // Promise.resolve: the builder would send the request again for every .then().
          const profQuery = Promise.resolve(supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle());
          parkGuardProfileRow(s.user.id, profQuery);
          const { data: prof } = await profQuery;
          if (prof) {
            if (!mounted) return;
            setIsStaff(false);
            setNeedsOnboarding(prof.onboarding_completed === false);
            setBlockReason(prof.plan_status === "cancelled" ? "cancelled" : prof.trial_end ? "trial" : "plan");
            setTrialEnd(prof.trial_end);
            setPlanEnd(prof.plan_end);
            setAccessLevel(prof.onboarding_completed === false ? "full" : computeTrialAccess(prof.plan_status, prof.trial_end, prof.plan_end));
            return;
          }
          // No profiles row under this session's own id — check whether
          // it's a staff session, and if so gate on their ASSIGNED
          // doctor's plan_status, so a suspended/expired doctor's staff
          // can't use their staff login as a workaround.
          const { data: staffRow } = await supabase
            .from("staff_members")
            .select("doctor_id, status")
            .eq("id", s.user.id)
            .maybeSingle();
          if (staffRow?.status !== "active") {
            // No profile and no active staff row: nothing grants this login
            // access (removed staff, orphaned account) — don't fall through to "full".
            if (mounted) { setIsStaff(true); setBlockReason("inactive"); setAccessLevel("blocked"); }
            return;
          }
          // Plain profiles SELECT is gated by "View Profile", which this
          // shouldn't depend on — use the narrow RPC instead.
          const { data } = await supabase.rpc("get_doctor_plan_details", { _doctor_id: staffRow.doctor_id });
          // plan_end was added after types.ts was generated.
          const detail = (data as any)?.[0] as { plan_status?: string; trial_end?: string | null; plan_end?: string | null } | undefined;
          if (!mounted) return;
          setIsStaff(true);
          setBlockReason(detail?.plan_status === "cancelled" ? "cancelled" : detail?.trial_end ? "trial" : "plan");
          setTrialEnd(detail?.trial_end ?? null);
          setPlanEnd(detail?.plan_end ?? null);
          setAccessLevel(computeTrialAccess(detail?.plan_status, detail?.trial_end, detail?.plan_end));
        }, 0);
      } else {
        setAccessLevel("full");
        setIsStaff(false);
      }
    });

    // Prime with current session in case no auth event fires immediately.
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      if (!mounted) return;
      setSession((prev: any) => prev ?? s);
      setLoading(false);
    });

    // Safety net: never stay in loading forever.
    const failsafe = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 4000);

    return () => {
      mounted = false;
      clearTimeout(failsafe);
      subscription.unsubscribe();
    };
  }, []);

  // Onboarding was finished in this tab (Onboarding.tsx announces it): the profile lookup above only runs on auth
  // events, so read it again, otherwise the doctor would be sent straight back to /onboarding.
  useEffect(() => {
    if (!session?.user?.id) return;
    const userId = session.user.id as string;
    const refresh = () => {
      supabase.from("profiles").select("*").eq("id", userId).maybeSingle().then(({ data: prof }) => {
        if (!prof || prof.onboarding_completed === false) return;
        setNeedsOnboarding(false);
        setBlockReason(prof.plan_status === "cancelled" ? "cancelled" : prof.trial_end ? "trial" : "plan");
        setTrialEnd(prof.trial_end);
        setPlanEnd(prof.plan_end);
        setAccessLevel(computeTrialAccess(prof.plan_status, prof.trial_end, prof.plan_end));
      });
    };
    window.addEventListener(ONBOARDING_COMPLETED_EVENT, refresh);
    return () => window.removeEventListener(ONBOARDING_COMPLETED_EVENT, refresh);
  }, [session]);

  if (loading) {
    return (
      <div className="min-h-screen flex" aria-busy="true">
        <Skeleton className="hidden lg:block w-64 h-screen rounded-none" />
        <div className="flex-1 p-6 space-y-6">
          <Skeleton className="h-8 w-56" />
          <div className="grid gap-4 md:grid-cols-3">
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (!session) return <Navigate to="/auth?mode=login" replace />;

  if (needsOnboarding && pathname !== "/onboarding") return <Navigate to="/onboarding" replace />;

  if (accessLevel === "blocked") {
    const logOut = () => supabase.auth.signOut().then(() => window.location.assign("/"));
    // Not an owner-facing plan wall: staff and orphaned logins can not pay for the clinic.
    if (blockReason === "inactive" || (isStaff && blockReason !== "cancelled")) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-secondary p-6">
          <div className="max-w-md text-center bg-card border rounded-2xl p-8 shadow-lg">
            <h1 className="font-heading font-bold text-2xl text-primary mb-2">Access unavailable</h1>
            <p className="text-muted-foreground">
              {blockReason === "inactive"
                ? "This login no longer has access to a clinic. Please contact your clinic administrator."
                : "Your clinic's Doctylia plan needs to be renewed. Please contact your administrator to restore access."}
            </p>
            <button onClick={logOut} className="mt-4 text-royal text-sm hover:underline block mx-auto">Log out</button>
          </div>
        </div>
      );
    }
    // Embedded directly rather than a link to /admin/billing: that route is behind this same
    // ProtectedRoute, so a blocked doctor would just hit this wall again.
    return (
      <PlanEndedWall
        reason={blockReason === "cancelled" ? "cancelled" : blockReason === "plan" ? "plan" : "trial"}
        endedOn={blockReason === "plan" ? planEnd : trialEnd}
        onLogOut={logOut}
      />
    );
  }

  return (
    <TrialStatusProvider value={{ accessLevel, isStaff, graceEndsAt: accessLevel === "grace" ? graceEndsAtFrom(trialEnd ?? planEnd) : null, kind: trialEnd ? "trial" : "plan" }}>
      {children}
    </TrialStatusProvider>
  );
};

export default ProtectedRoute;
