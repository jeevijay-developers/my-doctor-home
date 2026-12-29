// Step 2 of the self-service plan-upgrade flow. Verifies the payment ourselves (never trust the
// client), and ONLY on a verified payment applies the plan change.
//
// Easebuzz orders (gateway = 'easebuzz'): the browser sends { payment_id, order_id }; we ask
//   Easebuzz (transaction retrieve + reverse hash). 202 PAYMENT_PENDING while it is processing,
//   402 when it failed or was cancelled. easebuzz-callback (redirect/webhook) does the same.
// Mock orders (is_mock, PAYMENT_MODE=mock): HMAC against the local mock secret.
//
// The plan change itself lives in the SQL function apply_plan_upgrade_payment: it locks the
// payment row, only accepts 'created'/'failed'/'abandoned' rows, and flips the status and the plan
// in one transaction, so a double submit, a retry or the webhook can never apply one payment twice.
import { createClient } from "npm:@supabase/supabase-js@2";
import { hmacHex, timingSafeEqualHex, isExplicitMockMode, isEasebuzzMode, paymentsUnavailable, MOCK_SIGNING_SECRET, beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { easebuzzConfig } from "../_shared/easebuzz.ts";
import { applyPlanPayment, PLAN_PAYMENT_COLUMNS, type PlanPaymentRow, settleEasebuzzPlan } from "../_shared/easebuzzSettle.ts";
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
  const order_id = body?.order_id ?? body?.razorpay_order_id;
  if (!payment_id || !order_id) {
    return json(400, { error: "payment_id and order_id are required" });
  }

  const { data: row, error: payErr } = await admin
    .from("plan_upgrade_payments")
    .select(PLAN_PAYMENT_COLUMNS)
    .eq("id", payment_id)
    .eq("razorpay_order_id", order_id)
    .maybeSingle();
  if (payErr) return json(500, { error: payErr.message });
  if (!row) return json(404, { error: "No matching order found" });
  const payment = row as PlanPaymentRow;

  // ---- Easebuzz ----
  if (payment.gateway === "easebuzz") {
    const cfg = easebuzzConfig();
    if (!cfg) return paymentsUnavailable();
    const limited = await enforceRateLimit(admin, { key: `verify-plan-upgrade-payment:ip:${clientIp(req)}`, limit: 60, windowSeconds: 10 * 60 });
    if (limited) return limited;
    const outcome = await settleEasebuzzPlan(admin, cfg, payment);
    return json(outcome.status, outcome.body);
  }

  // ---- Mock (test payments) ----
  // Idempotent: a retry after we already applied this upgrade.
  // A captured SEATS row is not "done": a payment that could not be applied is
  // also 'captured' (+ needs_refund), so those always go through apply, which is
  // idempotent for applied rows and reports the not-applied shape for the rest.
  if (payment.status === "captured" && payment.kind !== "seats") {
    const { data: profile } = await admin.from("profiles").select("plan_tier").eq("id", payment.doctor_id).maybeSingle();
    return json(200, { ok: true, already_verified: true, plan_tier: profile?.plan_tier ?? payment.target_tier });
  }
  // A refunded (e.g. cancelled scheduled plan) or otherwise settled order can
  // never be re-verified with its old signature.
  if (payment.status !== "created" && payment.status !== "failed" && payment.status !== "abandoned") {
    return json(409, { error: "This payment can no longer be verified" });
  }
  if (!payment.is_mock || !mock) return json(400, { error: "This payment cannot be verified" });

  const { razorpay_payment_id, razorpay_signature } = body || {};
  if (!razorpay_payment_id || !razorpay_signature) {
    return json(400, { error: "razorpay_payment_id and razorpay_signature are required for test payments" });
  }
  const expectedSignature = await hmacHex(MOCK_SIGNING_SECRET, `${order_id}|${razorpay_payment_id}`);
  if (!timingSafeEqualHex(expectedSignature, razorpay_signature)) {
    // Do not write to the row here: this endpoint is unauthenticated and the
    // ids are not secret, so a bad signature must not be able to alter another
    // doctor's order.
    console.warn("verify-plan-upgrade-payment: signature mismatch", { payment_id });
    return json(400, { error: "Signature verification failed" });
  }

  const outcome = await applyPlanPayment(admin, payment.id, razorpay_payment_id, razorpay_signature);
  return json(outcome.status, outcome.body);
});
