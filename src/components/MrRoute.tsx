import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

type MrStatus = "pending" | "approved" | "suspended" | "rejected";
type RouteStatus = "loading" | "no-session" | "not-mr" | MrStatus;

// Mirrors SuperAdminRoute's status machine: resolve once, skip
// re-verification on token-refresh churn, fail safe to no-session.
const MrRoute = ({ children }: { children: React.ReactNode }) => {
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
        update((mr?.status as MrStatus | undefined) ?? "not-mr");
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

  if (status === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-royal" />
      </div>
    );
  }
  if (status === "no-session") return <Navigate to="/auth?mode=login" replace />;
  if (status === "not-mr") return <Navigate to="/" replace />;

  if (status === "pending") {
    return (
      <StatusScreen
        title="Your account is under review"
        message="Thanks for signing up as an MR. Super Admin will review your account shortly — you'll be able to use the dashboard once it's approved."
      />
    );
  }
  if (status === "suspended") {
    return (
      <StatusScreen
        title="Your MR account is suspended"
        message="Your account has been suspended. Please contact Doctylia support for details."
      />
    );
  }
  if (status === "rejected") {
    return (
      <StatusScreen
        title="Your MR application was not approved"
        message="Please contact Doctylia support if you think this is a mistake."
      />
    );
  }

  return <>{children}</>;
};

const StatusScreen = ({ title, message }: { title: string; message: string }) => (
  <div className="min-h-screen flex items-center justify-center bg-secondary px-4">
    <div className="max-w-md w-full bg-card rounded-2xl shadow-xl border border-border p-8 text-center space-y-4">
      <h1 className="font-heading font-bold text-xl text-primary">{title}</h1>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button variant="outline" onClick={() => supabase.auth.signOut().then(() => (window.location.href = "/auth"))}>
        Log out
      </Button>
    </div>
  </div>
);

export default MrRoute;
