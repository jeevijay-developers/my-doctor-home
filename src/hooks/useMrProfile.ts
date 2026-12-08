import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { MrProfileValues } from "@/lib/mrProfile";

export interface MrProfile {
  id: string;
  full_name: string;
  /** the MR's own referral code, shown under their name in the header */
  mr_code: string | null;
  phone: string;
  state: string;
  city: string | null;
  company: string | null;
  status: string;
  created_at: string;
}

const KEY = ["mr-profile"] as const;

// Reads the signed-in MR's own row (RLS allows only that row). Only columns that exist on the live table.
export function useMrProfile() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<MrProfile | null> => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return null;
      const { data, error } = await (supabase.from("mr_profiles" as any) as any)
        .select("id, full_name, mr_code, phone, state, city, company, status, created_at")
        .eq("id", auth.user.id)
        .maybeSingle();
      if (error) throw error;
      return (data as MrProfile | null) ?? null;
    },
  });

  // Single write path: the update_my_mr_profile RPC (id is always auth.uid() on the server).
  // onboarding=true uses complete_mr_onboarding, which also marks onboarding as done.
  const save = async (v: MrProfileValues, onboarding = false): Promise<{ ok: boolean; code: string }> => {
    const { error } = await supabase.rpc((onboarding ? "complete_mr_onboarding" : "update_my_mr_profile") as any, {
      _full_name: v.fullName,
      _state: v.state,
      _city: v.city,
      _company: v.company,
    });
    if (error) return { ok: false, code: error.message };
    await queryClient.invalidateQueries({ queryKey: KEY });
    return { ok: true, code: "" };
  };

  return { profile: query.data ?? null, loading: query.isLoading, error: query.error, save };
}
