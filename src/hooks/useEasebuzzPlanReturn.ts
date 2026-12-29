import { useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { readEasebuzzReturn, verifyWithRetry } from "@/lib/payments/easebuzzCheckout";
import { paymentErrorInfo } from "@/lib/paymentErrors";

/**
 * Back from an Easebuzz redirect after a plan payment (?ebz_kind=plan&ebz_payment=...&ebz_order=...):
 * confirm it with the server (idempotent; easebuzz-callback has usually applied it already) and
 * reload so the new plan shows everywhere. Mounted once in the admin layout.
 */
export function useEasebuzzPlanReturn() {
  useEffect(() => {
    const ret = readEasebuzzReturn("plan");
    if (!ret) return;
    (async () => {
      const { data, error } = await verifyWithRetry(() =>
        supabase.functions.invoke("verify-plan-upgrade-payment", { body: { payment_id: ret.paymentId, order_id: ret.orderId } }),
      );
      if (!error && data?.ok) {
        toast.success(data.scheduled ? "Payment received. Your new plan is scheduled." : "Payment received. Your plan is updated.");
        setTimeout(() => window.location.reload(), 1200);
        return;
      }
      if (!error && data?.pending) {
        toast.info("Your payment is still being processed. Your plan will update as soon as it is confirmed.");
        return;
      }
      const info = await paymentErrorInfo(error, "We could not confirm your payment. If money was taken, please contact support.");
      toast.error(info.message);
    })();
  }, []);
}
