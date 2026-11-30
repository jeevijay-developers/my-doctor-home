// Stands in for a payment gateway's hosted checkout while no gateway is
// connected (test payments). Like a real checkout popup, this
// function's ONLY job is to hand back a payment id + signature to the
// client — it never touches the appointments/payments/plan_upgrade_payments
// tables' business logic itself. verify-payment (booking) and
// verify-plan-upgrade-payment (plan upgrades) are what actually verify the
// signature and apply the real effect, using the exact same code path as a
// real payment either way.
//
// Checked against TWO tables because the same test-payment approval (src/lib/testPayment.ts) is used for both patient booking payments
// (public.payments) and doctor plan-upgrade payments
// (public.plan_upgrade_payments) — the caller doesn't know or care which
// table `payment_id` belongs to, so this tries both.
import { createClient } from "npm:@supabase/supabase-js@2";
import { hmacHex, MOCK_SIGNING_SECRET, mockId, isExplicitMockMode, paymentsUnavailable, beginPaymentRequest, json } from "../_shared/paymentMode.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  // Test payments exist only while PAYMENT_MODE=mock is set on purpose.
  if (!isExplicitMockMode()) return paymentsUnavailable();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }
  const { payment_id, result } = body || {};
  if (!payment_id || (result !== "success" && result !== "signature_mismatch")) {
    return json(400, { error: 'payment_id and result ("success" | "signature_mismatch") are required' });
  }

  let payment: { id: string; razorpay_order_id: string; status: string; is_mock: boolean } | null = null;
  const { data: bookingPayment, error: bookingErr } = await admin
    .from("payments").select("id, razorpay_order_id, status, is_mock").eq("id", payment_id).maybeSingle();
  if (bookingErr) return json(500, { error: bookingErr.message });
  payment = bookingPayment;
  if (!payment) {
    const { data: upgradePayment, error: upgradeErr } = await admin
      .from("plan_upgrade_payments").select("id, razorpay_order_id, status, is_mock").eq("id", payment_id).maybeSingle();
    if (upgradeErr) return json(500, { error: upgradeErr.message });
    payment = upgradePayment;
  }
  if (!payment) return json(404, { error: "No matching mock order found" });
  if (!payment.is_mock) return json(400, { error: "This payment was not created in mock mode" });
  // A retry after a failed signature check is expected (payments.status was
  // set to "failed" by verify-payment) — matches how a retry works
  // against a real gateway order, which wouldn't care about our internal
  // status either. Only block re-simulating an order that's already gone
  // through to a real outcome.
  if (payment.status === "captured" || payment.status === "refunded") {
    return json(400, { error: `This payment is already ${payment.status}` });
  }

  const razorpay_payment_id = mockId("pay");
  const correctSignature = await hmacHex(MOCK_SIGNING_SECRET, `${payment.razorpay_order_id}|${razorpay_payment_id}`);
  // A deliberately wrong signature for the "Simulate Signature Mismatch" test
  // scenario — verify-payment must reject this exactly like a
  // tampered real signature.
  const razorpay_signature = result === "success" ? correctSignature : `mismatch_${correctSignature.slice(8)}`;

  return json(200, {
    razorpay_order_id: payment.razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  });
});
