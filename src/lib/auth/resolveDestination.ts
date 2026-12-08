import { supabase } from "@/integrations/supabase/client";
import { readMrOnboarding } from "@/lib/mrOnboardingStatus";

export type Destination = { to: string } | { error: string };

// One place that decides where a freshly authenticated user belongs, since
// owners, superadmin Team members, doctor-owned clinic staff and doctors all
// sign in through the same phone + OTP form:
//   owner (user_roles 'admin')        -> /superadmin
//   active Team member                -> /superadmin   (inactive -> error)
//   active clinic staff               -> /admin/dashboard (inactive -> error)
//   active doctor login (staff role 'doctor') -> /admin/appointments?tab=queue
//   doctor                            -> /admin/dashboard, or /onboarding if unfinished
// `onboarding: true` marks a fresh login (records last_login_at and checks
// doctor onboarding); `false` is used when an existing session is merely being
// redirected away from the login page.
//
// An MR (user_roles-less, mr_profiles row only) routes to /mr/onboarding until onboarding is done, then to /mr
// whatever their status — MrRoute itself renders the pending/suspended/rejected screen
// vs. the dashboard, the same way ProtectedRoute keeps a blocked doctor/staff
// login mounted on one route instead of bouncing them.
export async function resolvePostLoginDestination(
  userId: string,
  { onboarding }: { onboarding: boolean },
): Promise<Destination> {
  const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (isAdmin) return { to: "/superadmin" };

  const { data: member } = await supabase
    .from("superadmin_team_members")
    .select("status")
    .eq("id", userId)
    .maybeSingle();
  if (member) {
    if (member.status !== "active") {
      return { error: "Your team account is inactive. Please contact an owner." };
    }
    if (onboarding) await supabase.rpc("touch_team_login");
    return { to: "/superadmin" };
  }

  const { data: staffRow } = await supabase
    .from("staff_members")
    .select("status, role")
    .eq("id", userId)
    .maybeSingle();
  if (staffRow) {
    if (staffRow.status !== "active") {
      return { error: "Your staff account is inactive. Please contact your clinic." };
    }
    if (onboarding) await supabase.rpc("touch_staff_login");
    // A doctor login spends the day in their own live queue.
    return { to: staffRow.role === "doctor" ? "/admin/appointments?tab=queue" : "/admin/dashboard" };
  }

  const { data: mrRow } = await (supabase.from("mr_profiles" as any) as any).select("status").eq("id", userId).maybeSingle();
  if (mrRow) {
    // Suspended MRs go to /mr, where MrRoute shows the suspended screen.
    if (mrRow.status === "suspended" || mrRow.status === "rejected") return { to: "/mr" };
    const done = await readMrOnboarding(userId);
    if (done === "error") return { error: "We couldn't load your account. Please try again." };
    return { to: done === "incomplete" ? "/mr/onboarding" : "/mr" };
  }

  if (!onboarding) return { to: "/admin/dashboard" };
  const { data: profile } = await supabase.from("profiles").select("onboarding_completed").single();
  return { to: profile?.onboarding_completed ? "/admin/dashboard" : "/onboarding" };
}
