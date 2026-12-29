// Verify-then-apply for Easebuzz orders, shared by verify-payment, verify-plan-upgrade-payment and
// easebuzz-callback. The ONLY evidence that a payment succeeded is Easebuzz's own server-to-server
// answer (transaction retrieve + reverse hash), never the browser or a posted form on its own.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type EasebuzzConfig, isFinalFailure, retrieveTransaction } from "./easebuzz.ts";
import { type BookingPaymentRow, type SettleOutcome, settleBookingPayment } from "./bookingSettlement.ts";

/** Paise we asked Easebuzz to collect (stored at order time), else the row amount. */
function expectedPaise(row: { amount: number | string; raw_response?: unknown }): number {
  const sent = Number((row.raw_response as { amount?: unknown } | null)?.amount);
  return Number.isFinite(sent) && sent > 0 ? Math.round(sent) : Math.round(Number(row.amount) * 100);
}

type Checked =
  | { kind: "paid"; easepayid: string; hash: string; mode: string | null; raw: Record<string, unknown> }
  | { kind: "outcome"; outcome: SettleOutcome };

async function checkWithGateway(
  cfg: EasebuzzConfig,
  table: "payments" | "plan_upgrade_payments",
  admin: SupabaseClient,
  row: { id: string; status: string; amount: number | string; razorpay_order_id: string; raw_response?: unknown },
): Promise<Checked> {
  const res = await retrieveTransaction(cfg, row.razorpay_order_id);
  if (!res.ok) {
    if (res.notFound) {
      return { kind: "outcome", outcome: { status: 202, body: { ok: false, pending: true, code: "PAYMENT_PENDING", message: "We have not received this payment yet." } } };
    }
    console.error("easebuzz retrieve failed", { table, id: row.id, error: res.error });
    return { kind: "outcome", outcome: { status: 502, body: { ok: false, code: "GATEWAY_ERROR", error: "We could not confirm the payment with the gateway. Please try again in a minute." } } };
  }
  const txn = res.txn;
  const status = txn.status.toLowerCase();
  if (status === "success") {
    if (txn.amountPaise !== expectedPaise(row)) {
      // Never apply a payment whose amount differs from the order (tampered or misconfigured).
      console.error("easebuzz amount mismatch", { table, id: row.id, paid: txn.amountPaise, expected: expectedPaise(row) });
      await admin.from(table).update({ needs_refund: true }).eq("id", row.id);
      return { kind: "outcome", outcome: { status: 409, body: { ok: false, code: "AMOUNT_MISMATCH", error: "The paid amount does not match this order. Our team will contact you.", refund_pending: true, payment_id: row.id } } };
    }
    if (!txn.easepayid) {
      return { kind: "outcome", outcome: { status: 502, body: { ok: false, code: "GATEWAY_ERROR", error: "The gateway answer had no payment id." } } };
    }
    return { kind: "paid", easepayid: txn.easepayid, hash: txn.hash, mode: txn.mode, raw: txn.raw };
  }
  if (isFinalFailure(status)) {
    // Retryable on our side: the patient/doctor can pay again with a fresh checkout of this order.
    if (row.status === "created") {
      await admin.from(table).update({ status: "failed" }).eq("id", row.id).eq("status", "created");
    }
    const cancelled = /cancel/.test(status);
    return {
      kind: "outcome",
      outcome: {
        status: 402,
        body: {
          ok: false,
          code: cancelled ? "PAYMENT_CANCELLED" : "PAYMENT_FAILED",
          gateway_status: txn.status,
          error: cancelled ? "The payment was cancelled. No money was taken." : "The payment did not go through. No money was taken; please try again.",
        },
      },
    };
  }
  return { kind: "outcome", outcome: { status: 202, body: { ok: false, pending: true, code: "PAYMENT_PENDING", gateway_status: txn.status, message: "Your payment is still being processed." } } };
}

export async function settleEasebuzzBooking(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  payment: BookingPaymentRow & { raw_response?: unknown },
): Promise<SettleOutcome> {
  const checked = await checkWithGateway(cfg, "payments", admin, payment);
  if (checked.kind === "outcome") return checked.outcome;
  // Keep the gateway's answer with the order (no card data: Easebuzz masks it).
  await admin.from("payments").update({
    raw_response: { ...(payment.raw_response as object ?? {}), gateway_result: checked.raw },
  }).eq("id", payment.id);
  return settleBookingPayment(admin, payment, {
    gatewayPaymentId: checked.easepayid,
    signature: checked.hash,
    gatewayLabel: "easebuzz",
    method: checked.mode,
  });
}

export type PlanPaymentRow = {
  id: string;
  doctor_id: string;
  target_tier: string;
  status: string;
  razorpay_order_id: string;
  is_mock: boolean;
  amount: number | string;
  kind: string;
  gateway: string | null;
  raw_response?: unknown;
};

export const PLAN_PAYMENT_COLUMNS = "id, doctor_id, target_tier, status, razorpay_order_id, is_mock, amount, kind, gateway, raw_response";

/** Applies a verified plan payment through the locked, idempotent SQL path and shapes the answer. */
export async function applyPlanPayment(admin: SupabaseClient, paymentId: string, gatewayPaymentId: string, signature: string): Promise<SettleOutcome> {
  const { data: result, error: applyErr } = await admin.rpc("apply_plan_upgrade_payment", {
    _payment_id: paymentId,
    _razorpay_payment_id: gatewayPaymentId,
    _signature: signature,
  });
  if (applyErr) {
    console.error("apply_plan_upgrade_payment failed", applyErr);
    return { status: 500, body: { error: "We could not apply your plan. Your payment is recorded; please contact support." } };
  }
  const r = result as any;
  if (!r?.ok && r?.needs_refund) {
    console.error("plan payment not applied, needs refund", { payment_id: paymentId, code: r.code });
    return { status: 200, body: { ok: false, code: r.code, needs_refund: true, payment_id: paymentId, kind: r.kind ?? "seats" } };
  }
  if (!r?.ok) {
    if (r?.code === "suspended") {
      return { status: 403, body: { error: "Your account is suspended. Your payment has been recorded; please contact support." } };
    }
    if (r?.code === "payment_reused") return { status: 409, body: { error: "This payment was already used for another order" } };
    return { status: 409, body: { error: "This payment can no longer be verified" } };
  }
  return {
    status: 200,
    body: {
      ok: true,
      plan_tier: r.plan_tier,
      scheduled: Boolean(r.scheduled),
      ...(r.activation_date ? { activation_date: r.activation_date } : {}),
      ...(r.already_verified ? { already_verified: true } : {}),
      ...(r.kind === "seats" ? { kind: "seats", seat_limit: r.seat_limit } : {}),
      ...(r.seats_clamped ? { seats_clamped: true } : {}),
    },
  };
}

export async function settleEasebuzzPlan(admin: SupabaseClient, cfg: EasebuzzConfig, payment: PlanPaymentRow): Promise<SettleOutcome> {
  if (payment.status === "captured") {
    // Already applied (apply_plan_upgrade_payment is idempotent and answers already_verified).
    return applyPlanPayment(admin, payment.id, "", "");
  }
  if (payment.status !== "created" && payment.status !== "failed" && payment.status !== "abandoned") {
    return { status: 409, body: { error: "This payment can no longer be verified" } };
  }
  const checked = await checkWithGateway(cfg, "plan_upgrade_payments", admin, payment);
  if (checked.kind === "outcome") return checked.outcome;
  await admin.from("plan_upgrade_payments").update({
    raw_response: { ...(payment.raw_response as object ?? {}), gateway_result: checked.raw },
  }).eq("id", payment.id);
  return applyPlanPayment(admin, payment.id, checked.easepayid, checked.hash);
}
