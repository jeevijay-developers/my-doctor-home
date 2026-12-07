import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

// The ONE place the MR dashboard gets referral and team figures from. The code and link are real (the caller's own,
// from get_my_mr_referral). Signed-up / paying counts, the MR team and the trial-ending list are not wired yet and
// stay empty, so the Home cards show their empty states. Connecting them later means changing this file only.

export interface MrTrialEnding {
  id: string;
  doctorName: string;
  specialty: string;
  city: string;
  daysLeft: number;
  /** "91" + 10 digits, used for the WhatsApp reminder */
  phone: string;
}

export interface MrTeamMember {
  id: string;
  name: string;
  /** ISO date */
  joinedAt: string;
  doctors: number;
}

export interface MrReferral {
  loading: boolean;
  /** null until it has loaded (or if it could not be loaded) */
  code: string | null;
  link: string | null;
  signedUp: number;
  /** of the signed-up doctors, how many are still on the free trial */
  onTrial: number;
  paying: number;
  trialsEnding: MrTrialEnding[];
  team: MrTeamMember[];
}

export function useMrReferral(): MrReferral {
  const query = useQuery({
    queryKey: ["mr-referral"],
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<{ code: string; link: string } | null> => {
      const { data, error } = (await supabase.rpc("get_my_mr_referral" as never)) as {
        data: unknown;
        error: Error | null;
      };
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { code?: string; link?: string } | null;
      return row?.code && row.link ? { code: row.code, link: row.link } : null;
    },
  });

  return {
    loading: query.isLoading,
    code: query.data?.code ?? null,
    link: query.data?.link ?? null,
    signedUp: 0,
    onTrial: 0,
    paying: 0,
    trialsEnding: [],
    team: [],
  };
}
