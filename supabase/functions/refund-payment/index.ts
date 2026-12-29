// Super Admin-triggered refund. Easebuzz payments (payments.gateway = 'easebuzz') are refunded
// through Easebuzz's Refund API FIRST; if Easebuzz refuses, nothing in the database changes.
// Test (mock) payments are refunded in the database only (no money moves). The refund flips the payment,
// `doctor_ledger` (`refunded = true, refunded_at = now(), paid = false`), the
// appointment and `invoices` (`status = 'refunded', refunded_at = now()`) so neither
// Doctor Net Earnings nor Platform Commission are overstated. Seat periods bought
// with a refunded plan payment are removed by the existing DB trigger.
import { createClient } from "npm:@supabase/supabase-js@2";
import { beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { easebuzzConfig, merchantRefundId as makeMerchantRefundId, refundTransaction } from "../_shared/easebuzz.ts";
import { hasSuperadminPermission } from "../_shared/superadminPermissions.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json(401, { error: "Missing authorization" });
  const scoped = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: claims } = await scoped.auth.getClaims(authHeader.slice(7));
  const uid = claims?.claims?.sub as string | undefined;
  if (!uid) return json(401, { error: "Invalid token" });
  const isAdmin = await hasSuperadminPermission(admin, uid, "payments.refund");
  if (!isAdmin) return json(403, { error: "Admin only" });

  let payment_id: string | undefined;
  let partial_amount: unknown; // optional partial refund in rupees
  try {
    const parsed = await req.json();
    ({ payment_id, partial_amount } = parsed ?? {});
  } catch {
    return json(400, { error: "Bad request" });
  }
  if (!payment_id) return json(400, { error: "payment_id is required" });

  const { data: payment, error: payErr } = await admin
    .from("payments")
    .select("id, status, appointment_id, amount, is_mock, transfer_status, raw_response, gateway, razorpay_payment_id")
    .eq("id", payment_id)
    .maybeSingle();
  if (payErr) return json(500, { error: payErr.message });
  if (!payment) return json(404, { error: "Payment not found" });
  if (payment.status !== "captured") {
    return json(400, { error: `Only captured payments can be refunded (this one is ${payment.status})` });
  }

  // Amounts are tracked in integer paise. `raw_response.refunded_paise_total` is the running
  // total of partial refunds already issued through this function.
  const totalPaise = Math.round(Number(payment.amount) * 100);
  const alreadyPaise = Math.max(0, Number((payment.raw_response as any)?.refunded_paise_total) || 0);
  const remainingPaise = totalPaise - alreadyPaise;
  let refundAmountPaise = remainingPaise; // default: refund whatever is left
  if (partial_amount !== undefined && partial_amount !== null) {
    if (typeof partial_amount !== "number" || !Number.isFinite(partial_amount) || partial_amount <= 0) {
      return json(400, { error: "partial_amount must be a positive number" });
    }
    refundAmountPaise = Math.round(partial_amount * 100);
    if (refundAmountPaise < 1 || refundAmountPaise > remainingPaise) {
      return json(400, { error: `partial_amount exceeds the refundable balance (${remainingPaise / 100})` });
    }
  }
  if (!Number.isFinite(remainingPaise) || remainingPaise <= 0) {
    return json(400, { error: "Nothing left to refund on this payment" });
  }
  const isFull = refundAmountPaise === remainingPaise;
  const refundedTotal = alreadyPaise + refundAmountPaise;

  const nowIso = new Date().toISOString();
  let bookkeepingWarning: string | null = null;

  // ---- GATEWAY REFUND (Easebuzz) before any bookkeeping ----
  const viaEasebuzz = payment.gateway === "easebuzz";
  let gatewayRefund: Record<string, unknown> | null = null;
  if (viaEasebuzz) {
    const cfg = easebuzzConfig();
    if (!cfg) return json(503, { error: "Easebuzz is not configured, so this payment cannot be refunded right now." });
    if (!payment.razorpay_payment_id) return json(400, { error: "This payment has no Easebuzz payment id to refund." });
    const recordedRefunds = Array.isArray((payment.raw_response as any)?.refunds) ? (payment.raw_response as any).refunds.length : 0;
    const merchantRefundId = makeMerchantRefundId(payment.id, recordedRefunds + 1);
    const res = await refundTransaction(cfg, { merchantRefundId, easepayid: payment.razorpay_payment_id, refundPaise: refundAmountPaise });
    if (!res.ok) {
      console.error("refund-payment: easebuzz refused", { payment_id: payment.id, error: res.error });
      return json(502, { error: `Easebuzz did not accept the refund: ${res.error}` });
    }
    gatewayRefund = { merchant_refund_id: merchantRefundId, refund_id: res.refundId, amount_paise: refundAmountPaise, at: nowIso, answer: res.raw };
  }
  const priorRefunds = Array.isArray((payment.raw_response as any)?.refunds) ? (payment.raw_response as any).refunds : [];
  const refundsLog = gatewayRefund ? { refunds: [...priorRefunds, gatewayRefund] } : {};

  // ---- BOOKKEEPING ----
  const noMoneyMoved = viaEasebuzz
    ? "Refund requested from Easebuzz; it usually reaches the patient in 5-7 working days."
    : "Test payment: no money moved (database-only refund).";
  if (!isFull) {
    await admin.from("payments").update({ raw_response: { ...(payment.raw_response as object ?? {}), ...refundsLog, refunded_paise_total: refundedTotal, note: noMoneyMoved } }).eq("id", payment.id);
    await admin.from("admin_audit_log").insert({
      admin_user_id: uid,
      action: "refund_payment_partial",
      target_table: "payments",
      target_id: payment.id,
      details: { amount_refunded: refundAmountPaise / 100, total_refunded: refundedTotal / 100, appointment_id: payment.appointment_id, is_mock: payment.is_mock, gateway: payment.gateway, money_moved: viaEasebuzz },
    });
    return json(200, {
      ok: true,
      payment_id: payment.id,
      status: "captured",
      partial: true,
      amount_refunded: refundAmountPaise / 100,
      remaining: (totalPaise - refundedTotal) / 100,
      is_mock: payment.is_mock,
      note: noMoneyMoved,
    });
  }

  await admin.from("payments").update({
    status: "refunded",
    needs_refund: false,
    transfer_status: "reversed",
    raw_response: { ...(payment.raw_response as object ?? {}), ...refundsLog, refunded_paise_total: refundedTotal, note: noMoneyMoved },
  }).eq("id", payment.id);
  await admin.from("doctor_ledger").update({ refunded: true, refunded_at: nowIso, paid: false }).eq("payment_id", payment.id);
  if (payment.appointment_id) {
    await admin.from("appointments").update({ status: "cancelled", payment_status: "refunded" }).eq("id", payment.appointment_id);
    const { error: invErr } = await admin.from("invoices").update({ status: "refunded", refunded_at: nowIso }).eq("appointment_id", payment.appointment_id);
    if (invErr) {
      console.error("refund-payment: invoice update failed", { payment_id: payment.id, appointment_id: payment.appointment_id, message: invErr.message });
      bookkeepingWarning = "The payment was marked refunded but the invoice could not be marked refunded.";
    }
  }
  await admin.from("admin_audit_log").insert({
    admin_user_id: uid,
    action: "refund_payment",
    target_table: "payments",
    target_id: payment.id,
    details: {
      amount: payment.amount,
      amount_refunded: refundAmountPaise / 100,
      appointment_id: payment.appointment_id,
      is_mock: payment.is_mock,
      gateway: payment.gateway,
      money_moved: viaEasebuzz,
    },
  });
  return json(200, {
    ok: true,
    payment_id: payment.id,
    status: "refunded",
    amount_refunded: refundAmountPaise / 100,
    is_mock: payment.is_mock,
    note: noMoneyMoved,
    ...(bookkeepingWarning ? { bookkeeping_warning: bookkeepingWarning } : {}),
  });
});
