// Step 2 of the pay-first patient booking flow: confirm the payment, then create the appointment
// (in _shared/bookingSettlement.ts) and record it in doctor_ledger (no platform commission: the
// doctor share is the full amount). Invoices are created by the DB trigger once the visit is
// completed and paid.
//
// Easebuzz orders (payments.gateway = 'easebuzz'): the browser sends only { payment_id, order_id };
//   we ask Easebuzz ourselves (transaction retrieve + reverse hash) and never trust the browser's
//   result. Answers 202 PAYMENT_PENDING while Easebuzz is still processing, 402 when it failed or
//   was cancelled. easebuzz-callback (Easebuzz's redirect/webhook) runs the same settlement, so
//   whichever arrives first books the appointment and the other answers with the same booking.
// Mock orders (PAYMENT_MODE=mock): a real HMAC check against the mock secret.
// This endpoint is unauthenticated and the ids are not secret, so nothing here may reveal or
// alter another patient's order on a bad request.
import { createClient } from "npm:@supabase/supabase-js@2";
import { hmacHex, timingSafeEqualHex, MOCK_SIGNING_SECRET, isExplicitMockMode, isEasebuzzMode, paymentsUnavailable, beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { easebuzzConfig } from "../_shared/easebuzz.ts";
import { BOOKING_PAYMENT_COLUMNS, type BookingPaymentRow, isBookingClaimable, isBookingSettled, settleBookingPayment } from "../_shared/bookingSettlement.ts";
import { settleEasebuzzBooking } from "../_shared/easebuzzSettle.ts";
import { clientIp, enforceRateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const mock = isExplicitMockMode();
  const easebuzz = isEasebuzzMode();
  if (!mock && !easebuzz) return paymentsUnavailable();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }
  const payment_id = body?.payment_id;
  // order_id is the gateway order (Easebuzz txnid); razorpay_order_id is the older name for it.
  const order_id = body?.order_id ?? body?.razorpay_order_id;
  if (!payment_id || !order_id) {
    return json(400, { error: "payment_id and order_id are required" });
  }

  const { data: row, error: payErr } = await admin
    .from("payments")
    .select(`${BOOKING_PAYMENT_COLUMNS}, raw_response`)
    .eq("id", payment_id)
    .eq("razorpay_order_id", order_id)
    .maybeSingle();
  if (payErr) return json(500, { error: payErr.message });
  if (!row) return json(404, { error: "No matching order found" });
  const payment = row as BookingPaymentRow & { raw_response: unknown };

  if (!isBookingSettled(payment) && !isBookingClaimable(payment)) {
    return json(409, { error: "This payment can no longer be verified" });
  }

  // ---- Easebuzz ----
  if (payment.gateway === "easebuzz") {
    const cfg = easebuzzConfig();
    if (!cfg) return paymentsUnavailable();
    // Each call asks Easebuzz once; keep a stranger from hammering the gateway with known ids.
    const limited = await enforceRateLimit(admin, { key: `verify-payment:ip:${clientIp(req)}`, limit: 60, windowSeconds: 10 * 60 });
    if (limited) return limited;
    const outcome = await settleEasebuzzBooking(admin, cfg, payment);
    return json(outcome.status, outcome.body);
  }

  // ---- Mock (test payments) ----
  if (!payment.is_mock || !mock) return json(400, { error: "This payment cannot be verified" });
  const { razorpay_payment_id, razorpay_signature } = body || {};
  if (!razorpay_payment_id || !razorpay_signature) {
    return json(400, { error: "razorpay_payment_id and razorpay_signature are required for test payments" });
  }
  const expectedSignature = await hmacHex(MOCK_SIGNING_SECRET, `${order_id}|${razorpay_payment_id}`);
  if (!timingSafeEqualHex(expectedSignature, razorpay_signature)) {
    console.warn("verify-payment: signature mismatch", { payment_id });
    return json(400, { error: "Signature verification failed" });
  }
  const outcome = await settleBookingPayment(admin, payment, {
    gatewayPaymentId: razorpay_payment_id,
    signature: razorpay_signature,
    gatewayLabel: "razorpay_mock",
  });
  return json(outcome.status, outcome.body);
});
