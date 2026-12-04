import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { extractInviteCode, type InviteFormValues } from "@/lib/mrInvites";

export interface MrInvite {
  id: string;
  doctor_name: string;
  /** "91" + 10 digits */
  phone: string;
  specialty: string;
  state: string;
  city: string;
  clinic_name: string | null;
  suggested_plan: "pro" | "premium";
  notes: string | null;
  status: string;
  /** 'invited' | 'expired' (expiry is worked out by the database) */
  effective_status: "invited" | "expired" | string;
  invited_at: string;
  expires_at: string;
  created_at: string;
}

export type InviteResult = { ok: boolean; code: string; id?: string; phone?: string };

const KEY = ["mr-invites"] as const;

const toArgs = (v: InviteFormValues) => ({
  _doctor_name: v.doctorName,
  _phone: v.phone,
  _specialty: v.specialty,
  _state: v.state,
  _city: v.city,
  _clinic_name: v.clinicName,
  _suggested_plan: v.suggestedPlan,
  _notes: v.notes,
  _contact_consent: v.consent,
});

// Every write goes through a SECURITY DEFINER function; the browser never writes to mr_invites directly.
export function useMrInvites() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<MrInvite[]> => {
      const { data, error } = await supabase.rpc("get_my_mr_invites" as any);
      if (error) throw error;
      return (data as MrInvite[] | null) ?? [];
    },
  });

  // Duplicate/rate-limit answers come back as { ok:false, code }; validation problems come back as errors.
  const call = async (fn: string, args?: Record<string, unknown>): Promise<InviteResult> => {
    const { data, error } = await supabase.rpc(fn as any, args as any);
    if (error) return { ok: false, code: extractInviteCode(error.message) };
    const res = (data ?? {}) as { ok?: boolean; code?: string; id?: string; phone?: string };
    if (res.ok === false) return { ok: false, code: res.code ?? "UNKNOWN" };
    await queryClient.invalidateQueries({ queryKey: KEY });
    return { ok: true, code: "", id: res.id, phone: res.phone };
  };

  return {
    invites: query.data ?? [],
    loading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    create: (v: InviteFormValues) => call("create_mr_invite", toArgs(v)),
    update: (id: string, v: InviteFormValues) => call("update_mr_invite", { _id: id, ...toArgs(v) }),
    reinvite: (id: string) => call("reinvite_mr_invite", { _id: id }),
    remove: async (id: string): Promise<InviteResult> => {
      const { error } = await supabase.rpc("delete_mr_invite" as any, { _id: id } as any);
      if (error) return { ok: false, code: extractInviteCode(error.message) };
      await queryClient.invalidateQueries({ queryKey: KEY });
      return { ok: true, code: "" };
    },
  };
}
