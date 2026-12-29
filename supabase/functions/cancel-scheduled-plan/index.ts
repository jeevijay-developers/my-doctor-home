import { createClient } from "npm:@supabase/supabase-js@2";
import { beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { easebuzzConfig, merchantRefundId as makeMerchantRefundId, refundTransaction } from "../_shared/easebuzz.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json(401, { error: "Missing authorization header" });

  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !user) return json(401, { error: "Unauthorized" });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }

  const { pending_plan_id } = body || {};
  if (!pending_plan_id) {
    return json(400, { error: "pending_plan_id is required" });
  }

  // Claim the pending plan first (delete returns the row), so two concurrent
  // cancels can't both refund, and the cron can't activate it mid-cancel.
  const { data: claimed, error: claimErr } = await admin
    .from("pending_plans")
    .delete()
    .eq("id", pending_plan_id)
    .eq("doctor_id", user.id)
    .select("id, doctor_id, payment_id, target_tier, activation_date");
  if (claimErr) return json(500, { error: claimErr.message });
  const pendingPlan = claimed?.[0];
  if (!pendingPlan) return json(404, { error: "Pending plan not found or already processed" });

  let refunded = false;
  let refundFailed = false;
  if (pendingPlan.payment_id) {
    const { data: payment } = await admin
      .from("plan_upgrade_payments")
      .select("id, status, is_mock, amount, gateway, razorpay_payment_id, raw_response")
      .eq("id", pendingPlan.payment_id)
      .maybeSingle();

    if (payment && payment.status === "captured" && payment.gateway === "easebuzz") {
      // Real money: ask Easebuzz to refund the full amount first. If it refuses, the payment stays
      // captured and is flagged needs_refund (superadmin refunds it by hand); the plan stays cancelled.
      const cfg = easebuzzConfig();
      const merchantRefundId = makeMerchantRefundId(payment.id, 1);
      const res = cfg && payment.razorpay_payment_id
        ? await refundTransaction(cfg, { merchantRefundId, easepayid: payment.razorpay_payment_id, refundPaise: Math.round(Number(payment.amount) * 100) })
        : { ok: false as const, error: cfg ? "no Easebuzz payment id" : "Easebuzz not configured" };
      if (res.ok) {
        const { error } = await admin.from("plan_upgrade_payments").update({
          status: "refunded",
          updated_at: new Date().toISOString(),
          raw_response: { ...(payment.raw_response as object ?? {}), refunds: [{ merchant_refund_id: merchantRefundId, refund_id: res.refundId, amount: payment.amount, at: new Date().toISOString(), answer: res.raw }] },
        }).eq("id", payment.id);
        if (error) console.error("cancel-scheduled-plan: refund sent but the record update failed", { payment_id: payment.id, message: error.message });
        refunded = true;
      } else {
        console.error("cancel-scheduled-plan: easebuzz refund failed", { payment_id: payment.id, error: res.error });
        await admin.from("plan_upgrade_payments").update({
          needs_refund: true,
          needs_refund_reason: "cancel_refund_failed",
          updated_at: new Date().toISOString(),
        }).eq("id", payment.id);
        refundFailed = true;
      }
    } else if (payment && payment.status === "captured") {
      // Test (mock) payment: marked refunded in the database only and no money moves,
      // so `refunded` stays false.
      // The seat-period cleanup is a DB trigger on this update, so a failed
      // update must not be treated as success.
      let markErr: { message?: string } | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const { error } = await admin
          .from("plan_upgrade_payments")
          .update({ status: "refunded", updated_at: new Date().toISOString() })
          .eq("id", payment.id);
        markErr = error;
        if (!error) break;
      }
      if (markErr) {
        console.error("cancel-scheduled-plan: recording the cancelled payment failed", {
          payment_id: payment.id, pending_plan_id: pendingPlan.id, refunded, message: markErr.message,
        });
        return json(502, { error: "The scheduled plan was cancelled but its payment record could not be updated - contact support." });
      }
    }
  }

  // Audit log (admin_audit_log has admin_user_id / target_table / target_id)
  const { error: auditErr } = await admin.from("admin_audit_log").insert({
    admin_user_id: user.id,
    action: "cancelled_scheduled_plan",
    target_table: "pending_plans",
    target_id: pendingPlan.id,
    details: {
      doctor_id: user.id,
      target_tier: pendingPlan.target_tier,
      payment_id: pendingPlan.payment_id,
      refunded,
      refund_failed: refundFailed,
      cancelled_at: new Date().toISOString(),
    },
  });
  if (auditErr) console.error("cancel-scheduled-plan: audit insert failed", auditErr);

  return json(200, {
    ok: true,
    refunded,
    message: refunded
      ? "Scheduled plan cancelled. Your refund has been initiated and usually reaches you in 5-7 working days."
      : refundFailed
        ? "Scheduled plan cancelled. We could not start the refund automatically; our team will refund you within 2 working days."
        : "Scheduled plan cancelled.",
  });
});
