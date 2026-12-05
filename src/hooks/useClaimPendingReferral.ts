import { useEffect } from "react";
import { toast } from "sonner";
import { claimReferral } from "@/lib/referralsDiscounts/api";
import { clearStoredReferral, getStoredReferral, isTerminalClaimCode } from "@/lib/referralsDiscounts/capture";

let inFlight = false;

/**
 * Claims the referral code saved from ?ref= once a doctor (never staff or superadmin) is signed in.
 * Silent: the stored code is cleared when it worked or can never work; a transient failure keeps it for the next visit.
 */
export function useClaimPendingReferral(enabled: boolean) {
  useEffect(() => {
    if (!enabled || inFlight) return;
    const code = getStoredReferral();
    if (!code) return;
    inFlight = true;
    (async () => {
      try {
        const res = await claimReferral(code);
        if (res?.ok) {
          clearStoredReferral();
          toast.success(res.welcome_percent ? `Referral code applied. You get ${res.welcome_percent}% off your first plan payment.` : "Referral code applied.");
        } else if (isTerminalClaimCode(res?.code)) {
          clearStoredReferral();
        }
      } catch {
        // Network or server hiccup: keep the code and try again on the next visit.
      } finally {
        inFlight = false;
      }
    })();
  }, [enabled]);
}
