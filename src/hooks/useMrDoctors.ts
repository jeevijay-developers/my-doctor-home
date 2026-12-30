import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { resolveStatus, type MrDoctorStatus } from "@/lib/mrDoctorStatus";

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
  /** only from the newer get_my_mr_doctor_list (doctor status migration); mapped from the old columns when absent */
  status?: MrDoctorStatus;
  /** the current paid plan came from a test payment */
  is_test?: boolean;
  plan_tier?: string | null;
  /** monthly | yearly */
  plan_billing_period?: string | null;
  plan_end?: string | null;
  trial_end?: string | null;
  trial_active?: boolean;
  trial_days_left?: number | null;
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
    // Unpaid doctors whose free trial is still running.
    onTrial: doctors.filter((d) => resolveStatus(d) === "unpaid" && (d.trial_active ?? d.plan_status === "trial")).length,
    // Every doctor on a paid plan, including one bought with a test payment (shown with a note on the dashboard).
    paying: doctors.filter((d) => resolveStatus(d) === "paid").length,
    payingTest: doctors.filter((d) => resolveStatus(d) === "paid" && d.is_test).length,
    counts: {
      onboarding: doctors.filter((d) => resolveStatus(d) === "onboarding").length,
      unpaid: doctors.filter((d) => resolveStatus(d) === "unpaid").length,
      paid: doctors.filter((d) => resolveStatus(d) === "paid").length,
      expired: doctors.filter((d) => resolveStatus(d) === "expired").length,
    },
  };
}

/** "+91 98765 43210" from whatever form the phone is stored in; "—" when missing. */
export function formatDoctorPhone(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : "—";
}
