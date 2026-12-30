import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMrDoctors } from "@/hooks/useMrDoctors";

// The ONE place the MR dashboard gets referral and team figures from. The code and link are real (the caller's own,
// from get_my_mr_referral). Signed-up / on-trial / paying counts are real, taken from the doctors who used this MR's
// code (get_my_mr_doctors). The MR team and the trial-ending list are not wired yet and stay empty, so the Home cards
// show their empty states. Connecting them later means changing this file only.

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
  payingTest: number;
  trialsEnding: MrTrialEnding[];
  team: MrTeamMember[];
}

export function useMrReferral(): MrReferral {
  const query = useQuery({
    queryKey: ["mr-referral"],
    staleTime: 5 * 60 * 1000,
    retry: false, // not available yet (migration not applied): show "will appear here soon" straight away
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

  const doctors = useMrDoctors();

  return {
    loading: query.isLoading,
    code: query.data?.code ?? null,
    link: query.data?.link ?? null,
    signedUp: doctors.signedUp,
    onTrial: doctors.onTrial,
    paying: doctors.paying,
    payingTest: doctors.payingTest,
    trialsEnding: [],
    team: [],
  };
}
