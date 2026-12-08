import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

// The doctors who signed up with this MR's code. Read-only: get_my_mr_doctors returns only these columns for the
// caller's own doctors (never patients, appointments, revenue, invoices or prescriptions).

export type MrDoctorOnboarding = "onboarding" | "live";
export type MrDoctorPlan = "trial" | "paying" | "expired";

export interface MrDoctor {
  /** only from get_my_mr_doctor_list (commission migration); absent from the older get_my_mr_doctors */
  doctor_id?: string;
  cycles_done?: number;
  max_cycles?: number;
  earned?: number;
  full_name: string;
  specialization: string | null;
  city: string | null;
  clinic_name: string | null;
  phone: string | null;
  signed_up_at: string;
  onboarding_status: MrDoctorOnboarding;
  plan_status: MrDoctorPlan;
}

export function useMrDoctors() {
  const query = useQuery({
    queryKey: ["mr-doctors"],
    staleTime: 60 * 1000,
    queryFn: async (): Promise<MrDoctor[]> => {
      // The richer list (doctor id, cycles, earnings) first; the original list when it does not exist yet.
      const rich = (await supabase.rpc("get_my_mr_doctor_list" as never)) as { data: unknown; error: Error | null };
      if (!rich.error) return Array.isArray(rich.data) ? (rich.data as MrDoctor[]) : [];
      const { data, error } = (await supabase.rpc("get_my_mr_doctors" as never)) as {
        data: unknown;
        error: Error | null;
      };
      if (error) throw error;
      return Array.isArray(data) ? (data as MrDoctor[]) : [];
    },
  });

  const doctors = query.data ?? [];
  return {
    doctors,
    loading: query.isLoading,
    error: query.isError,
    refetch: () => query.refetch(),
    signedUp: doctors.length,
    onTrial: doctors.filter((d) => d.plan_status === "trial").length,
    paying: doctors.filter((d) => d.plan_status === "paying").length,
  };
}

/** "+91 98765 43210" from whatever form the phone is stored in; "—" when missing. */
export function formatDoctorPhone(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : "—";
}
