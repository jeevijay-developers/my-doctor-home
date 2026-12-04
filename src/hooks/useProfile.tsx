import { createContext, useContext, useEffect, useId, useRef, useState, useCallback, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { takeGuardProfileRow } from "@/lib/guardProfileRow";
import type { Permissions, PermissionKey } from "@/lib/staffPermissions";

// Staff-aware: a logged-in staff member has no profiles row of their own
// (handle_new_user() deliberately skips creating one for them — see the
// staff_management_core migration), so this hook resolves `profile` to the
// ASSIGNED DOCTOR's own profile row instead. That keeps `profile.id` equal
// to the doctor's id for both actors, so every existing page's
// `.eq("doctor_id", profile.id)` query pattern keeps working unchanged for
// staff too — each table's own RLS policy is what actually decides whether
// the staff member can read/write those specific rows.
//
// If the staff member wasn't granted "View Profile", the doctor-profile
// fetch itself is blocked by RLS; `profile` then falls back to a minimal
// stub carrying only `id` so `doctor_id` lookups elsewhere keep working,
// while richer personal fields simply come through empty (the whole point
// of gating "View Profile" is exactly to hide those, not other modules).
export type ProfileState = {
  profile: Tables<"profiles"> | null;
  loading: boolean;
  setProfile: (p: Tables<"profiles"> | null) => void;
  refetch: () => Promise<void>;
  isStaff: boolean;
  // Signed in, but neither a doctor nor an ACTIVE staff member (disabled / unknown
  // staff). Such a session has no permissions at all.
  noAccess: boolean;
  staffPermissions: Permissions;
  staffName: string | null;
  can: (key: PermissionKey) => boolean;
  // The actual logged-in auth user's own id — unlike `profile.id`, this is
  // NEVER swapped to the doctor's id for a staff session. Needed anywhere
  // that must address "this specific person" (e.g. support tickets,
  // notifications) rather than "this clinic".
  authUserId: string | null;
  // Who this login is inside the clinic: the clinic owner (a profiles row), a doctor
  // login (staff_members.role = 'doctor'), or other staff. A session without access
  // counts as 'staff' so nothing owner-only ever shows for it.
  role: ProfileRole;
  // The practitioner this login sees patients as: the owner's own practitioner row
  // (practitioners.user_id = auth user), a doctor login's staff_members.practitioner_id,
  // or null for reception staff.
  myPractitionerId: string | null;
};

export type ProfileRole = "owner" | "staff" | "doctor";

// Realtime refetches keep the existing object when nothing changed, so
// components holding form state keyed on `profile` don't reset under the user.
const sameRow = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The actual fetch + local state, shared by both the context provider below
// and the standalone fallback. `enabled=false` skips the fetch entirely
// (used when a ProfileContext higher up the tree already owns it) — hooks
// must still be called unconditionally, so the skip happens inside the
// effect, not by conditionally calling this hook.
function useProfileState(enabled: boolean): ProfileState {
  const [profile, setProfile] = useState<Tables<"profiles"> | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [isStaff, setIsStaff] = useState(false);
  const [noAccess, setNoAccess] = useState(false);
  const [staffPermissions, setStaffPermissions] = useState<Permissions>({});
  const [staffName, setStaffName] = useState<string | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [role, setRole] = useState<ProfileRole>("owner");
  const [myPractitionerId, setMyPractitionerId] = useState<string | null>(null);

  const ownPractitionerCache = useRef<{ userId: string; id: string } | null>(null);

  // `reuseGuardRow` is only true for the first load after mount: ProtectedRoute may just have read
  // this same row, so that answer is taken once instead of asking again. Every refetch is fresh.
  const loadProfile = useCallback(async (reuseGuardRow: boolean) => {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user ?? null;
    setAuthUserId(user?.id ?? null);
    if (!user) { setLoading(false); return; }

    // The own-practitioner lookup runs in parallel with the profile fetch. It is resolved once per
    // auth user and remembered: realtime refetches must not repeat it. A failed lookup is logged and
    // just leaves it null; it must never stop the profile from loading.
    const cachedPractitionerId = ownPractitionerCache.current?.userId === user.id ? ownPractitionerCache.current.id : null;
    const fetchOwnRow = async () => {
      const shared = reuseGuardRow ? takeGuardProfileRow(user.id) : null;
      if (shared) {
        try {
          const r = await shared;
          // A failed shared read is not "no row": ask again for ourselves.
          if (!r.error) return { data: r.data as Tables<"profiles"> | null };
        } catch {
          // fall through to our own read
        }
      }
      return supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    };
    const [{ data: ownProfile }, practitionerRes] = await Promise.all([
      fetchOwnRow(),
      cachedPractitionerId
        ? Promise.resolve(null)
        : supabase.from("practitioners").select("id").eq("user_id", user.id).maybeSingle(),
    ]);
    if (ownProfile) {
      let ownPractitionerId = cachedPractitionerId;
      if (practitionerRes) {
        if (practitionerRes.error) console.error("Could not load your practitioner record:", practitionerRes.error);
        ownPractitionerId = practitionerRes.data?.id ?? null;
        // Only a found row is remembered, so a row created later is still picked up.
        if (ownPractitionerId) ownPractitionerCache.current = { userId: user.id, id: ownPractitionerId };
      }
      setProfile((prev) => (sameRow(prev, ownProfile) ? prev : ownProfile));
      setRole("owner");
      setMyPractitionerId(ownPractitionerId);
      setIsStaff(false);
      setNoAccess(false);
      setStaffPermissions({});
      setStaffName(null);
      setLoading(false);
      return;
    }

    const { data: staffRow } = await supabase
      .from("staff_members")
      .select("doctor_id, staff_name, permissions, status, role, practitioner_id")
      .eq("id", user.id)
      .maybeSingle();

    if (staffRow && staffRow.status === "active") {
      setIsStaff(true);
      setNoAccess(false);
      setStaffPermissions((staffRow.permissions as Permissions) || {});
      setStaffName(staffRow.staff_name);
      const isDoctorLogin = staffRow.role === "doctor";
      setRole(isDoctorLogin ? "doctor" : "staff");
      setMyPractitionerId(isDoctorLogin ? (staffRow.practitioner_id ?? null) : null);
      const { data: doctorProfile } = await supabase.from("profiles").select("*").eq("id", staffRow.doctor_id).maybeSingle();
      const next = doctorProfile ?? ({ id: staffRow.doctor_id } as Tables<"profiles">);
      setProfile((prev) => (sameRow(prev, next) ? prev : next));
    } else {
      setProfile(null);
      setIsStaff(false);
      setNoAccess(true);
      setStaffPermissions({});
      setStaffName(null);
      setRole("staff");
      setMyPractitionerId(null);
    }
    setLoading(false);
  }, []);

  const fetchProfile = useCallback(() => loadProfile(false), [loadProfile]);

  useEffect(() => {
    if (!enabled) return;
    loadProfile(true);
  }, [enabled, loadProfile]);

  // Keep the profile live: a plan change made elsewhere (superadmin edit,
  // payment webhook, expiry cron) shows up without a reload. If the viewer
  // can't read the row (staff without "View Profile"), no events arrive and
  // nothing changes.
  const channelId = useId();
  const profileId = profile?.id;
  useEffect(() => {
    if (!enabled || !profileId) return;
    const channel = supabase
      .channel(`profile-live-${profileId}-${channelId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${profileId}` }, () => {
        fetchProfile();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [enabled, profileId, channelId, fetchProfile]);

  // Doctors always pass every check — the permission system exists
  // exclusively to restrict staff, never the doctor's own account.
  const can = useCallback((key: PermissionKey) => (noAccess ? false : !isStaff || staffPermissions[key] === true), [noAccess, isStaff, staffPermissions]);

  return { profile, loading, setProfile, refetch: fetchProfile, isStaff, noAccess, staffPermissions, staffName, can, authUserId, role, myPractitionerId };
}

const ProfileContext = createContext<ProfileState | null>(null);

// Wrap a subtree (the whole /admin/* app — see AdminDashboard.tsx) in this
// ONCE so every component under it (sidebar, route guards, individual
// pages) reads the exact same isStaff/permissions snapshot from a single
// fetch, instead of each of the ~15 call sites independently re-fetching on
// its own mount. That per-component fetching was the root cause of staff
// sometimes appearing to have the wrong access: e.g. the sidebar's own
// independent fetch hadn't resolved yet (isStaff still false on its first
// render) while a page's PermissionGate had already resolved correctly, so
// the sidebar would briefly list links the staff member didn't actually
// have — cosmetic, but exactly the "sees access that wasn't granted"
// symptom, and it came from state fragmentation, not the underlying data.
export const ProfileProvider = ({ children }: { children: ReactNode }) => {
  const state = useProfileState(true);
  return <ProfileContext.Provider value={state}>{children}</ProfileContext.Provider>;
};

// Reads the shared ProfileContext when available. Falls back to its own
// standalone fetch when used outside a ProfileProvider (e.g.
// UpgradeCheckoutDialog rendered from ProtectedRoute's suspended-account
// wall, which appears before the /admin/* tree — and its ProfileProvider —
// ever mounts), so behavior there is unchanged.
export const useProfile = (): ProfileState => {
  const ctx = useContext(ProfileContext);
  const standalone = useProfileState(!ctx);
  return ctx ?? standalone;
};
