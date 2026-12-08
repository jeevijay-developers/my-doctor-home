import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import MrLogoutDialog from "@/components/mr/MrLogoutDialog";
import { readMrOnboarding } from "@/lib/mrOnboardingStatus";
import { MR_ONBOARDING_COMPLETED_EVENT } from "@/lib/onboardingEvents";

type MrStatus = "pending" | "approved" | "suspended" | "rejected";
// "needs-onboarding" = an active MR who has not finished /mr/onboarding; "load-error" = onboarding state could not be read.
type RouteStatus = "loading" | "no-session" | "not-mr" | "needs-onboarding" | "load-error" | MrStatus;

// Mirrors SuperAdminRoute's status machine: resolve once, skip
// re-verification on token-refresh churn, fail safe to no-session.
// requireOnboarding (default) sends an MR who has not onboarded to /mr/onboarding; the onboarding page itself
// passes false, and an MR who has already onboarded is sent on to /mr from there.
const MrRoute = ({ children, requireOnboarding = true }: { children: React.ReactNode; requireOnboarding?: boolean }) => {
  const [status, setStatus] = useState<RouteStatus>("loading");
  const statusRef = useRef<RouteStatus>("loading");
  const resolvedRef = useRef(false);

  const update = (next: RouteStatus) => {
    statusRef.current = next;
    if (next !== "loading") resolvedRef.current = true;
    setStatus((prev) => (prev === next ? prev : next));
  };

  useEffect(() => {
    let mounted = true;

    const verify = (session: any) => {
      if (!session) {
        if (mounted && statusRef.current === "loading") update("no-session");
        return;
      }
      // Already resolved to a terminal MR state — a token refresh must not
      // re-trigger a flicker back through "loading".
      if (statusRef.current !== "loading" && statusRef.current !== "no-session") return;

      setTimeout(async () => {
        const { data: mr } = await (supabase.from("mr_profiles" as any) as any)
          .select("status")
          .eq("id", session.user.id)
          .maybeSingle();
        if (!mounted) return;
        const mrStatus = mr?.status as MrStatus | undefined;
        if (!mrStatus) return update("not-mr");
        if (mrStatus === "suspended" || mrStatus === "rejected") return update(mrStatus);
        const onboarding = await readMrOnboarding(session.user.id);
        if (!mounted) return;
        update(onboarding === "error" ? "load-error" : onboarding === "incomplete" ? "needs-onboarding" : mrStatus);
      }, 0);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      verify(session);
    });
    supabase.auth.getSession().then(({ data: { session } }) => verify(session));

    const failsafe = setTimeout(() => {
      if (mounted && !resolvedRef.current) update("no-session");
    }, 5000);

    return () => {
      mounted = false;
      clearTimeout(failsafe);
      subscription.unsubscribe();
    };
  }, []);

  // /mr/onboarding announces that the MR finished: read the onboarding state again instead of trusting the answer
  // this (reused) instance resolved before the save. Fails safe: anything but a clean "complete" changes nothing.
  useEffect(() => {
    const refresh = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: mr } = await (supabase.from("mr_profiles" as any) as any).select("status").eq("id", session.user.id).maybeSingle();
      const mrStatus = mr?.status as MrStatus | undefined;
      if (!mrStatus || mrStatus === "suspended" || mrStatus === "rejected") return;
      if ((await readMrOnboarding(session.user.id)) === "complete") update(mrStatus);
    };
    window.addEventListener(MR_ONBOARDING_COMPLETED_EVENT, refresh);
    return () => window.removeEventListener(MR_ONBOARDING_COMPLETED_EVENT, refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-royal" />
      </div>
    );
  }
  if (status === "no-session") return <Navigate to="/auth?mode=login" replace />;
  if (status === "not-mr") return <Navigate to="/" replace />;

  // 'rejected' is a leftover value (approval was removed as a business rule); it must not reach the dashboard.
  if (status === "suspended" || status === "rejected") {
    return (
      <StatusScreen
        title="Your MR account is suspended"
        message="Your account has been suspended. Please contact Doctylia support for details."
      />
    );
  }

  if (status === "load-error") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-secondary px-4">
        <div className="max-w-md w-full bg-card rounded-2xl shadow-xl border border-border p-8 text-center space-y-4">
          <h1 className="font-heading font-bold text-xl text-primary">We couldn't load your account</h1>
          <p className="text-sm text-muted-foreground">Please check your connection and try again.</p>
          <Button onClick={() => window.location.reload()}>Try again</Button>
        </div>
      </div>
    );
  }

  if (status === "needs-onboarding") {
    return requireOnboarding ? <Navigate to="/mr/onboarding" replace /> : <>{children}</>;
  }

  // pending / approved with onboarding complete
  if (!requireOnboarding) return <Navigate to="/mr" replace />;
  return <>{children}</>;
};

const StatusScreen = ({ title, message }: { title: string; message: string }) => {
  const [logoutOpen, setLogoutOpen] = useState(false);
  return (
  <div className="min-h-screen flex items-center justify-center bg-secondary px-4">
    <div className="max-w-md w-full bg-card rounded-2xl shadow-xl border border-border p-8 text-center space-y-4">
      <h1 className="font-heading font-bold text-xl text-primary">{title}</h1>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => setLogoutOpen(true)}>
        Log out
      </Button>
    </div>
    <MrLogoutDialog open={logoutOpen} onOpenChange={setLogoutOpen} />
  </div>
  );
};

export default MrRoute;
