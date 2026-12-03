// RETIRED (owner decision 2026-12-03): Multiple doctors is included in Premium at no extra cost per
// doctor, so extra doctor seats are no longer sold. Every call answers 410 SEATS_RETIRED; nothing is
// priced, written or sent to a payment gateway. The function stays deployed (instead of being deleted)
// so an old browser tab gets a clear answer instead of a 404.
import { beginPaymentRequest, json } from "../_shared/paymentMode.ts";

Deno.serve((req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  return json(410, {
    error: "Doctor seats are no longer sold. Multiple doctors is included in Premium.",
    code: "SEATS_RETIRED",
  });
});
