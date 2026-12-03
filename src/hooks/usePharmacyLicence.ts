import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";

export interface PharmacyLicence { licenceNo: string | null; pharmacistReg: string | null; loading: boolean }

const clean = (v: unknown): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  return t || null;
};

/** The clinic's drug licence and registered pharmacist numbers, for printed documents. Never throws. */
export function usePharmacyLicence(): PharmacyLicence {
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const [state, setState] = useState<PharmacyLicence>({ licenceNo: null, pharmacistReg: null, loading: !!doctorId });

  useEffect(() => {
    if (!doctorId) { setState({ licenceNo: null, pharmacistReg: null, loading: false }); return; }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    Promise.resolve(
      supabase.from("pharmacy_settings").select("pharmacy_license_number, pharmacist_registration_number").eq("doctor_id", doctorId).maybeSingle(),
    )
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) return setState({ licenceNo: null, pharmacistReg: null, loading: false });
        setState({ licenceNo: clean(data.pharmacy_license_number), pharmacistReg: clean(data.pharmacist_registration_number), loading: false });
      })
      .catch(() => { if (!cancelled) setState({ licenceNo: null, pharmacistReg: null, loading: false }); });
    return () => { cancelled = true; };
  }, [doctorId]);

  return state;
}
