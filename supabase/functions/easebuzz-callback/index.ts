// Easebuzz -> Doctylia. Two kinds of POST arrive here (deploy with verify_jwt = false: Easebuzz sends
// no Supabase JWT):
//  1. ?src=browser : Easebuzz's surl/furl. The patient's/doctor's browser is posted here when the
//     checkout finishes outside our page (redirect flow). We settle the payment and send the browser
//     back to the page it came from (return_url saved at order time, our origins only) with
//     ?ebz_payment=<id>&ebz_order=<txnid>&ebz_kind=booking|plan so the page can show the result.
//  2. no src       : Easebuzz's server webhook. Easebuzz only calls the merchant's registered domain,
//     so the dashboard points at https://www.doctylia.com/api/easebuzz/webhook, which forwards the raw
//     body here (api/easebuzz/webhook.ts, as in Hostylia). Lets a booking or plan be applied even when
//     the browser was closed right after paying. A webhook is acted on only when its key is ours AND its
//     reverse hash matches (a "%25" double-encoded body is accepted too); unsigned refund notifications
//     are acknowledged and ignored (refunds are started and recorded by refund-payment).
//
// The posted body is NOT trusted: it only tells us which txnid to look at. The payment is confirmed
// with Easebuzz itself (transaction retrieve + reverse hash) and applied through the same idempotent code as verify-payment /
// verify-plan-upgrade-payment, so a webhook and the browser arriving together cannot double-apply.
import { createClient } from "npm:@supabase/supabase-js@2";
import { easebuzzConfig, isRefundNotification, isValidReverseHash, missingConfigMessage, parseGatewayBody, verifyPostedForm } from "../_shared/easebuzz.ts";
import { BOOKING_PAYMENT_COLUMNS, type BookingPaymentRow } from "../_shared/bookingSettlement.ts";
import { PLAN_PAYMENT_COLUMNS, type PlanPaymentRow, settleEasebuzzBooking, settleEasebuzzPlan } from "../_shared/easebuzzSettle.ts";
import { safeReturnUrl } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const TXNID_RE = /^DY[BP][A-Z0-9]{20}$/;

/** A real notification is a few KB (Hostylia). */
const MAX_BODY_BYTES = 32 * 1024;

/** Caller-supplied text for a log line: printable, short. */
function forLog(v: string | undefined): string {
  return (v ?? "").replace(/[^\w.:-]/g, "?").slice(0, 64);
}

function page(title: string, message: string, status = 200): Response {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${esc(title)}</h1><p>${esc(message)}</p><p>You can close this window.</p></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

function backTo(returnUrl: string, params: Record<string, string>): Response {
  const u = new URL(returnUrl);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Response(null, { status: 303, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const fromBrowser = url.searchParams.get("src") === "browser";
  if (req.method !== "POST") {
    return fromBrowser ? page("Payment", "Nothing to show here.", 405) : new Response("Method not allowed", { status: 405 });
  }

  const cfg = easebuzzConfig();
  if (!cfg) {
    console.error("easebuzz-callback:", missingConfigMessage());
    return fromBrowser ? page("Payment", "Payments are not available right now.", 503) : new Response("Not configured", { status: 503 });
  }

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return new Response("Payload too large", { status: 413 });
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  const contentType = req.headers.get("content-type");
  let fields = parseGatewayBody(raw, contentType);

  if (!fromBrowser) {
    if (isRefundNotification(fields)) {
      // Unsigned; refunds are started and recorded by refund-payment / cancel-scheduled-plan.
      console.log("easebuzz-callback: refund notification ignored", { merchant_refund_id: forLog(fields.merchant_refund_id), status: forLog(fields.refund_status) });
      return new Response("ok", { status: 200 });
    }
    if (!fields.txnid || !fields.hash) return new Response("Invalid payload", { status: 400 });
    const verified = await verifyPostedForm(cfg, raw, contentType);
    if (!verified) {
      // A stream of these for real txnids means a wrong salt / environment: payments then only settle
      // through the page's own verification.
      console.error("easebuzz-callback: signature check failed; txnid", forLog(fields.txnid), fields.key === cfg.key ? "(key is ours)" : "(key is NOT ours)");
      return new Response("Invalid signature", { status: 401 });
    }
    fields = verified;
  } else if (fields.hash && !(await isValidReverseHash(cfg, fields))) {
    // Browser return: the form only says which txnid to look at; Easebuzz's own answer decides.
    console.warn("easebuzz-callback: posted hash did not match (re-checking with Easebuzz)", { txnid: forLog(fields.txnid) });
  }

  const txnid = (fields.txnid || "").trim();
  if (!TXNID_RE.test(txnid)) {
    // Not one of our orders (another integration on the account): acknowledge so the sender stops retrying.
    console.warn("easebuzz-callback: unknown txnid shape", { txnid: forLog(txnid) });
    return fromBrowser ? page("Payment", "We could not find this payment.", 404) : new Response("ignored", { status: 200 });
  }

  const isPlan = txnid.startsWith("DYP");
  let paymentId: string | null = null;
  let returnUrl: string | null = null;
  let outcome: { status: number; body: Record<string, unknown> };

  if (isPlan) {
    const { data: row, error } = await admin.from("plan_upgrade_payments").select(PLAN_PAYMENT_COLUMNS)
      .eq("razorpay_order_id", txnid).eq("gateway", "easebuzz").maybeSingle();
    if (error) return new Response("error", { status: 500 });
    if (!row) return fromBrowser ? page("Payment", "We could not find this payment.", 404) : new Response("unknown order", { status: 200 });
    const p = row as PlanPaymentRow;
    paymentId = p.id;
    returnUrl = safeReturnUrl((p.raw_response as { return_url?: unknown } | null)?.return_url);
    outcome = await settleEasebuzzPlan(admin, cfg, p);
  } else {
    const { data: row, error } = await admin.from("payments").select(`${BOOKING_PAYMENT_COLUMNS}, raw_response`)
      .eq("razorpay_order_id", txnid).eq("gateway", "easebuzz").maybeSingle();
    if (error) return new Response("error", { status: 500 });
    if (!row) return fromBrowser ? page("Payment", "We could not find this payment.", 404) : new Response("unknown order", { status: 200 });
    const p = row as BookingPaymentRow & { raw_response: unknown };
    paymentId = p.id;
    returnUrl = safeReturnUrl((p.raw_response as { return_url?: unknown } | null)?.return_url);
    outcome = await settleEasebuzzBooking(admin, cfg, p);
  }

  const ok = outcome.status === 200 && outcome.body.ok === true;
  const pending = outcome.body.pending === true;
  console.log("easebuzz-callback", { txnid, fromBrowser, status: outcome.status, code: outcome.body.code ?? null });

  if (!fromBrowser) {
    // Webhook: 200 once handled (also for a definitive failure), 5xx to ask Easebuzz to retry.
    return new Response(ok ? "ok" : pending ? "pending" : "handled", { status: outcome.status >= 500 ? 502 : 200 });
  }

  if (returnUrl && paymentId) {
    // The page re-verifies (verify-payment / verify-plan-upgrade-payment are idempotent) and shows the result.
    return backTo(returnUrl, { ebz_payment: paymentId, ebz_order: txnid, ebz_kind: isPlan ? "plan" : "booking" });
  }
  if (ok) return page("Payment received", isPlan ? "Your plan payment was received." : "Your payment was received and your appointment is confirmed.");
  if (pending) return page("Payment processing", "Your payment is still being processed. You will get a confirmation shortly.");
  return page("Payment not completed", String(outcome.body.message || outcome.body.error || "The payment did not go through."));
});
