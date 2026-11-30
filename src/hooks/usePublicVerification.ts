import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { parseVerificationStatus, type VerificationStatus } from "@/lib/doctorVerification";

type Rpc = (name: string, args: object) => Promise<{ data: unknown; error: unknown }>;

/** Whether Doctylia verified this doctor's registration. Any failure (e.g. function not deployed yet) just means no badge. */
export function usePublicVerification(doctorId: string | undefined): VerificationStatus {
  const [status, setStatus] = useState<VerificationStatus>("unverified");

  useEffect(() => {
    if (!doctorId) return;
    let live = true;
    (async () => {
      try {
        const { data, error } = await (supabase as unknown as { rpc: Rpc }).rpc("get_public_verification", { _doctor_id: doctorId });
        if (live && !error) setStatus(parseVerificationStatus(data));
      } catch {
        // the badge stays hidden
      }
    })();
    return () => { live = false; };
  }, [doctorId]);

  return status;
}
