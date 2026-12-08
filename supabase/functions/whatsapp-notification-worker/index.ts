// WhatsApp notification worker: runs every 2 minutes from pg_cron (migration
// 20261201100000_whatsapp_notifications.sql).
//
//   A. enqueue_whatsapp_time_reminders(): adds the 24h / 2h clinic reminders and the
//      online-consultation reminder for appointments entering their window.
//   B. claim_whatsapp_outbox(): claims due rows (FOR UPDATE SKIP LOCKED), and for each one
//      re-reads the appointment, checks the message still applies (a booking confirmed or
//      cancelled meanwhile is skipped), applies the per-clinic rate limit, writes
//      notification_logs, sends the approved template and records the outcome.
//
// Auth: the x-worker-secret header (a random secret the migration stored in Vault, checked
// through verify_whatsapp_worker_secret), or the service role key as a Bearer token.
// Delivery is best effort: nothing here can affect the appointment that caused it.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  beginNotificationRequest, json, listWhatsAppTemplates, sendWhatsAppTemplate, type SendResult,
} from "../_shared/notificationProviders.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import {
  amountParam, buildPharmacyBatchRecall, buildPharmacyBill, buildPharmacyPaymentDue, buildPharmacyPaymentReceived,
  buildPharmacyReturn, buildTemplate, clinicParam, doctorParam, paymentModeParam, formatDateLabel, formatTimeLabel, isWhatsAppTemplateName,
  manageSuffix, safeParam, templateNeedsAppointment, whatsappRecipient, type BuiltTemplate, type WhatsAppTemplateName,
} from "../_shared/whatsappTemplates.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const BATCH = 50;
const TIME_BUDGET_MS = 45_000;
const MAX_ATTEMPTS = 3;
const RATE_LIMIT = { limit: 300, windowSeconds: 3600 }; // automatic messages per clinic per hour

type OutboxRow = {
  id: string; appointment_id: string | null; doctor_id: string; template_name: string;
  dedupe_key: string; payload: Record<string, unknown>; attempts: number;
};

type Appointment = {
  id: string; doctor_id: string; practitioner_id: string | null; patient_name: string; patient_phone: string;
  date: string; time_slot: string | null; token_number: string | null; queue_number: number | null;
  status: string; payment_status: string; amount: number; appointment_type: string;
  zoom_join_url: string | null; meeting_link: string | null; gateway_payment_id: string | null;
  payment_reference: string | null; payment_method: string | null;
  serving_started_at: string | null; skipped_at: string | null;
};

type Clinic = { full_name: string | null; clinic_name: string | null; locality: string | null; city: string | null; slug: string | null };

const APPOINTMENT_COLUMNS =
  "id, doctor_id, practitioner_id, patient_name, patient_phone, date, time_slot, token_number, queue_number, status, " +
  "payment_status, amount, appointment_type, zoom_join_url, meeting_link, gateway_payment_id, payment_reference, " +
  "payment_method, serving_started_at, skipped_at";

Deno.serve(async (req) => {
  const preflight = beginNotificationRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!(await isSystemCaller(req))) return json(401, { error: "Unauthorized" });

  // Diagnostic (system callers only): which templates WhatsApp Manager has, in which language
  // and status. Names and statuses only, never credentials.
  const body = await req.json().catch(() => ({}));
  if (body?.action === "list_templates") {
    try {
      const templates = await listWhatsAppTemplates(true);
      return json(200, { ok: true, templates });
    } catch (e) {
      return json(502, { error: e instanceof Error ? e.message : "Could not list templates" });
    }
  }

  const started = Date.now();
  const { data: enqueued, error: remErr } = await admin.rpc("enqueue_whatsapp_time_reminders");
  if (remErr) console.error("whatsapp-worker: reminder enqueue failed", { code: remErr.code, message: remErr.message });
  const { error: dueErr } = await admin.rpc("enqueue_pharmacy_payment_due_reminders");
  if (dueErr) console.error("whatsapp-worker: pharmacy due enqueue failed", { code: dueErr.code, message: dueErr.message });

  const { data: claimed, error: claimErr } = await admin.rpc("claim_whatsapp_outbox", { batch_limit: BATCH });
  if (claimErr) {
    console.error("whatsapp-worker: claim failed", { code: claimErr.code, message: claimErr.message });
    return json(500, { error: "Could not claim outbox rows" });
  }

  const rows = (claimed || []) as OutboxRow[];
  const outcome: Record<string, number> = {};
  const clinics = new Map<string, Clinic | null>();
  const doctors = new Map<string, string | null>();

  for (const row of rows) {
    if (Date.now() - started > TIME_BUDGET_MS) {
      // Out of time: hand the rest back untouched (attempt not counted).
      await admin.from("whatsapp_outbox").update({ status: "pending", attempts: Math.max(0, row.attempts - 1) }).eq("id", row.id);
      outcome.deferred = (outcome.deferred ?? 0) + 1;
      continue;
    }
    let result: string;
    try {
      result = await processRow(row, clinics, doctors);
    } catch (e) {
      console.error("whatsapp-worker: row crashed", { id: row.id, template: row.template_name, error: String(e) });
      await finish(row, "failed", e instanceof Error ? e.message : String(e), true);
      result = "error";
    }
    outcome[result] = (outcome[result] ?? 0) + 1;
  }

  return json(200, { ok: true, reminders_enqueued: enqueued ?? 0, claimed: rows.length, outcome });
});

async function isSystemCaller(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ") && auth.slice(7) === SUPABASE_SERVICE_ROLE_KEY) return true;
  const secret = req.headers.get("x-worker-secret") || "";
  if (secret.length < 32) return false;
  const { data, error } = await admin.rpc("verify_whatsapp_worker_secret", { _secret: secret });
  if (error) console.error("whatsapp-worker: secret check failed", { code: error.code, message: error.message });
  return data === true;
}

async function processRow(row: OutboxRow, clinics: Map<string, Clinic | null>, doctors: Map<string, string | null>): Promise<string> {
  if (!isWhatsAppTemplateName(row.template_name)) {
    await finish(row, "skipped", `Unknown template ${row.template_name}`);
    return "skipped";
  }
  if (!templateNeedsAppointment(row.template_name)) {
    return await processNonAppointmentRow(row, clinics);
  }
  if (!row.appointment_id) {
    await finish(row, "skipped", "No appointment");
    return "skipped";
  }

  const { data: appt, error } = await admin.from("appointments").select(APPOINTMENT_COLUMNS).eq("id", row.appointment_id).maybeSingle();
  if (error) throw new Error(`appointment load failed: ${error.message}`);
  if (!appt) {
    await finish(row, "skipped", "Appointment no longer exists");
    return "skipped";
  }
  const a = appt as unknown as Appointment;

  const stale = staleReason(row.template_name, a, row.payload);
  if (stale) {
    await finish(row, "skipped", stale);
    return "skipped";
  }

  const to = whatsappRecipient(a.patient_phone);
  if (!to) {
    await finish(row, "skipped", "No valid WhatsApp number");
    return "skipped";
  }

  const clinic = await loadClinic(a.doctor_id, clinics);
  if (!clinic?.slug) {
    await finish(row, "failed", "Clinic has no website address (slug)");
    return "failed";
  }
  const doctorName = await loadDoctorName(a, clinic, doctors);

  const built = await buildForAppointment(row.template_name, a, clinic, doctorName, row.payload);

  // Per-clinic cap on automatic messages. Over the cap: try again in 15 minutes (attempt not counted).
  const limited = await enforceRateLimit(admin, { key: `notify:whatsapp:auto:${a.doctor_id}`, ...RATE_LIMIT });
  if (limited) {
    await admin.from("whatsapp_outbox").update({
      status: "pending", attempts: Math.max(0, row.attempts - 1),
      run_after: new Date(Date.now() + 15 * 60_000).toISOString(),
      last_error: limited.status === 429 ? "Clinic hourly message limit reached" : "Rate limiter unavailable",
    }).eq("id", row.id);
    return "deferred";
  }

  // One log row per outbox row (same dedupe key). A retry reuses it; one already sent is never resent.
  const { data: existing } = await admin.from("notification_logs").select("id, status").eq("dedupe_key", row.dedupe_key).maybeSingle();
  if (existing && (existing.status === "sent" || existing.status === "simulated")) {
    await finish(row, "sent", null);
    return "already_sent";
  }
  let logId = existing?.id as string | undefined;
  if (!logId) {
    const { data: log, error: logErr } = await admin.from("notification_logs").insert({
      patient_id: null, // see the migration header: appointment messages never pin a patient row
      doctor_id: a.doctor_id, appointment_id: a.id, channel: "whatsapp",
      notification_type: row.template_name, template_name: row.template_name, dedupe_key: row.dedupe_key,
      recipient: to, message: built.preview, status: "pending", is_test: false,
    }).select("id").single();
    if (logErr || !log) {
      if (logErr?.code === "23505") { // a parallel run logged it first
        await finish(row, "sent", null);
        return "already_sent";
      }
      throw new Error(`notification_logs insert failed: ${logErr?.message}`);
    }
    logId = log.id;
  }

  const sent = await sendWhatsAppTemplate({ to, ...built });
  await recordLog(logId!, sent);

  if (sent.status === "failed") {
    const retry = !!sent.retryable && row.attempts < MAX_ATTEMPTS;
    await finish(row, retry ? "retry" : "failed", sent.error_message, false, row.attempts);
    return retry ? "retry" : "failed";
  }
  await finish(row, "sent", null);
  return sent.status;
}

/**
 * Pharmacy messages (not about an appointment). The recall carries what it needs on its payload
 * (its free-text staff note is never sent); the others re-read the sale now, so the message
 * shows current figures and is skipped when it no longer applies.
 */
async function processNonAppointmentRow(row: OutboxRow, clinics: Map<string, Clinic | null>): Promise<string> {
  const prepared = await preparePharmacyMessage(row, clinics);
  if ("skip" in prepared) {
    await finish(row, "skipped", prepared.skip);
    return "skipped";
  }
  const { to, built } = prepared;

  const limited = await enforceRateLimit(admin, { key: `notify:whatsapp:auto:${row.doctor_id}`, ...RATE_LIMIT });
  if (limited) {
    await admin.from("whatsapp_outbox").update({
      status: "pending", attempts: Math.max(0, row.attempts - 1),
      run_after: new Date(Date.now() + 15 * 60_000).toISOString(),
      last_error: limited.status === 429 ? "Clinic hourly message limit reached" : "Rate limiter unavailable",
    }).eq("id", row.id);
    return "deferred";
  }

  // One log row per outbox row (same dedupe key). A retry reuses it; one already sent is never resent.
  const { data: existing } = await admin.from("notification_logs").select("id, status").eq("dedupe_key", row.dedupe_key).maybeSingle();
  if (existing && (existing.status === "sent" || existing.status === "simulated")) {
    await finish(row, "sent", null);
    return "already_sent";
  }
  let logId = existing?.id as string | undefined;
  if (!logId) {
    const { data: log, error: logErr } = await admin.from("notification_logs").insert({
      patient_id: null, // never pin a patient row (release_provisional_patient keeps referenced patients)
      doctor_id: row.doctor_id, appointment_id: null, channel: "whatsapp",
      notification_type: row.template_name, template_name: row.template_name, dedupe_key: row.dedupe_key,
      recipient: to, message: built.preview, status: "pending", is_test: false,
    }).select("id").single();
    if (logErr || !log) {
      if (logErr?.code === "23505") { // a parallel run logged it first
        await finish(row, "sent", null);
        return "already_sent";
      }
      throw new Error(`notification_logs insert failed: ${logErr?.message}`);
    }
    logId = log.id;
  }

  const sent = await sendWhatsAppTemplate({ to, ...built });
  await recordLog(logId!, sent);

  if (sent.status === "failed") {
    const retry = !!sent.retryable && row.attempts < MAX_ATTEMPTS;
    await finish(row, retry ? "retry" : "failed", sent.error_message, false, row.attempts);
    return retry ? "retry" : "failed";
  }
  await finish(row, "sent", null);
  return sent.status;
}

type Prepared = { to: string; built: BuiltTemplate } | { skip: string };

type PharmacySale = {
  id: string; doctor_id: string; patient_id: string | null; invoice_id: string | null; label_number: number | null;
  total_amount: number; payment_status: string; payment_method: string | null; created_at: string;
};
const SALE_COLUMNS = "id, doctor_id, patient_id, invoice_id, label_number, total_amount, payment_status, payment_method, created_at";

const payloadText = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Recipient + built template for a pharmacy outbox row, or why it no longer applies. */
async function preparePharmacyMessage(row: OutboxRow, clinics: Map<string, Clinic | null>): Promise<Prepared> {
  const t = row.template_name as WhatsAppTemplateName;

  if (t === "pharmacy_batch_recall") {
    const to = whatsappRecipient(String(row.payload.patient_phone ?? ""));
    if (!to) return { skip: "No valid WhatsApp number" };
    return { to, built: buildPharmacyBatchRecall(payloadText(row.payload.patient_name), payloadText(row.payload.clinic_name)) };
  }

  const patientId = payloadText(row.payload.patient_id);
  if (!patientId) return { skip: "No patient" };
  const { data: patient, error: pErr } = await admin.from("patients").select("name, phone, doctor_id").eq("id", patientId).maybeSingle();
  if (pErr) throw new Error(`patient load failed: ${pErr.message}`);
  if (!patient || patient.doctor_id !== row.doctor_id) return { skip: "Patient no longer exists" };
  const to = whatsappRecipient(patient.phone as string | null);
  if (!to) return { skip: "No valid WhatsApp number" };
  const name = (patient.name as string | null) ?? null;
  const c = await loadClinic(row.doctor_id, clinics);
  const clinic = clinicParam(c?.clinic_name, c?.full_name);
  const now = new Date().toISOString();

  switch (t) {
    case "pharmacy_bill_generated": {
      const sale = await loadSale(payloadText(row.payload.sale_id), row.doctor_id);
      if (!sale) return { skip: "Sale no longer exists" };
      if (sale.payment_status === "refunded" || Number(sale.total_amount) <= 0) return { skip: "Bill fully returned" };
      return { to, built: buildPharmacyBill(name, clinic, await billNumber(sale), Number(sale.total_amount), sale.created_at, sale.payment_status === "paid") };
    }
    case "pharmacy_payment_received": {
      const ids = Array.isArray(row.payload.sale_ids) ? (row.payload.sale_ids as unknown[]).map(String) : [];
      if (!ids.length) return { skip: "No bills" };
      const { data, error } = await admin.from("pharmacy_sales").select(SALE_COLUMNS)
        .in("id", ids.slice(0, 200)).eq("doctor_id", row.doctor_id).eq("payment_status", "paid");
      if (error) throw new Error(`sales load failed: ${error.message}`);
      const sales = (data ?? []) as unknown as PharmacySale[];
      const total = sales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
      if (!sales.length || total <= 0) return { skip: "Nothing collected" };
      return { to, built: buildPharmacyPaymentReceived(name, total, clinic, now, paymentModeParam(sales.map((s) => s.payment_method)), sales.length) };
    }
    case "pharmacy_return_processed": {
      const sale = await loadSale(payloadText(row.payload.sale_id), row.doctor_id);
      if (!sale) return { skip: "Sale no longer exists" };
      const refund = Number(row.payload.refund_amount);
      if (!Number.isFinite(refund) || refund <= 0) return { skip: "No refund amount" };
      return { to, built: buildPharmacyReturn(name, await billNumber(sale), clinic, now, refund) };
    }
    case "pharmacy_payment_due": {
      const { data, error } = await admin.from("pharmacy_sales").select("total_amount, created_at")
        .eq("doctor_id", row.doctor_id).eq("patient_id", patientId).eq("payment_status", "unpaid").gt("total_amount", 0)
        .order("created_at", { ascending: true }).limit(500);
      if (error) throw new Error(`outstanding load failed: ${error.message}`);
      const bills = data ?? [];
      const total = bills.reduce((sum, b) => sum + Number(b.total_amount || 0), 0);
      if (!bills.length || total <= 0) return { skip: "Balance already cleared" };
      return { to, built: buildPharmacyPaymentDue(name, clinic, total, bills.length, bills[0].created_at as string) };
    }
    default:
      return { skip: `Unsupported template ${t}` };
  }
}

async function loadSale(id: string | null, doctorId: string): Promise<PharmacySale | null> {
  if (!id) return null;
  const { data, error } = await admin.from("pharmacy_sales").select(SALE_COLUMNS).eq("id", id).eq("doctor_id", doctorId).maybeSingle();
  if (error) throw new Error(`sale load failed: ${error.message}`);
  return (data as unknown as PharmacySale | null) ?? null;
}

/** The invoice number printed on the bill (INV-2026-0012), else the sale label number. */
async function billNumber(sale: PharmacySale): Promise<string | null> {
  if (sale.invoice_id) {
    const { data } = await admin.from("invoices").select("invoice_number").eq("id", sale.invoice_id).maybeSingle();
    if (data?.invoice_number) return String(data.invoice_number);
  }
  return sale.label_number != null ? String(sale.label_number) : null;
}

/** Why a queued message no longer applies, or null when it should still go out. */
function staleReason(t: WhatsAppTemplateName, a: Appointment, payload: Record<string, unknown>): string | null {
  const live = a.status === "pending" || a.status === "confirmed";
  const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  switch (t) {
    case "appointment_booking_received":
      return a.status === "pending" ? null : `Status is now ${a.status}`;
    case "appointment_confirmed":
    case "online_consultation_confirmed":
    case "appointment_reminder":
    case "online_consultation_reminder":
      if (a.status !== "confirmed") return `Status is now ${a.status}`;
      if (t.startsWith("online") && !joinLink(a)) return "No meeting link";
      if (t.endsWith("reminder") && startsAt(a) !== null && startsAt(a)! < Date.now()) return "Appointment already started";
      return null;
    case "appointment_rescheduled":
      if (!live) return `Status is now ${a.status}`;
      if (String(payload.date ?? "") !== a.date || normTime(payload.time_slot) !== normTime(a.time_slot)) return "Rescheduled again";
      return null;
    case "appointment_cancelled":
      return a.status === "cancelled" ? null : `Status is now ${a.status}`;
    case "appointment_missed":
      return a.status === "no_show" ? null : `Status is now ${a.status}`;
    case "review_request":
      return a.status === "completed" ? null : `Status is now ${a.status}`;
    case "payment_received":
      return a.payment_status === "paid" ? null : `Payment is now ${a.payment_status}`;
    case "payment_refunded":
      return a.payment_status === "refunded" ? null : `Payment is now ${a.payment_status}`;
    case "queue_turn_alert":
      if (!live || a.serving_started_at || a.skipped_at) return "No longer waiting";
      if (a.date !== todayIst) return "Not today";
      return null;
    default:
      return `Template ${t} is not sent for appointments`;
  }
}

async function buildForAppointment(
  t: WhatsAppTemplateName, a: Appointment, clinic: Clinic, doctor: string, payload: Record<string, unknown>,
): Promise<BuiltTemplate> {
  const patient = safeParam(a.patient_name, "Patient");
  const clinicLabel = safeParam(
    [clinic.clinic_name, clinic.locality, clinic.city].map((s) => (s ?? "").trim()).filter(Boolean)
      .filter((s, i, all) => all.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i).join(", "),
    "the clinic",
  );
  const date = formatDateLabel(a.date) ?? "your appointment date";
  const time = formatTimeLabel(a.time_slot) ?? "your booked time";
  const token = safeParam(a.token_number, "Not assigned");
  const manage = manageSuffix(clinic.slug!, a.token_number);
  const slug = clinic.slug!;

  switch (t) {
    case "appointment_booking_received":
      return buildTemplate(t, [patient, doctor, clinicLabel, date, time, token], manage);
    case "appointment_confirmed":
      return buildTemplate(t, [patient, doctor, clinicLabel, date, time, token, paymentLine(a)], manage);
    case "online_consultation_confirmed":
      return buildTemplate(t, [patient, doctor, date, time, token, joinLink(a)!], null);
    case "appointment_reminder":
      return buildTemplate(t, [patient, doctor, date, time, clinicLabel, token], manage);
    case "online_consultation_reminder":
      return buildTemplate(t, [patient, doctor, date, time, joinLink(a)!], null);
    case "appointment_rescheduled":
      return buildTemplate(t, [patient, doctor, date, time, token], manage);
    case "appointment_cancelled":
      return buildTemplate(t, [patient, doctor, date, time, refundLine(a)], slug);
    case "queue_turn_alert":
      return buildTemplate(t, [patient, doctor, safeParam(a.queue_number, token), safeParam(payload.patients_ahead, "0")], manage);
    case "appointment_missed":
      return buildTemplate(t, [patient, doctor, date], slug);
    case "payment_received":
      return buildTemplate(t, [patient, amountParam(a.amount), doctor, date, paymentId(a)], manage);
    case "payment_refunded": {
      const refund = await loadRefund(a);
      return buildTemplate(t, [patient, refund.amount, doctor, refund.reference], null);
    }
    case "review_request":
      return buildTemplate(t, [patient, doctor], slug);
    default:
      throw new Error(`Template ${t} is not built for appointments`);
  }
}

function joinLink(a: Appointment): string | null {
  const l = (a.zoom_join_url || a.meeting_link || "").trim();
  return l || null;
}

function normTime(v: unknown): string {
  return String(v ?? "").trim().slice(0, 5);
}

function startsAt(a: Appointment): number | null {
  if (!a.time_slot) return null;
  const t = Date.parse(`${a.date}T${normTime(a.time_slot)}:00+05:30`);
  return Number.isNaN(t) ? null : t;
}

function paymentLine(a: Appointment): string {
  const amt = `₹${amountParam(a.amount)}`;
  if (a.payment_status === "paid") return a.gateway_payment_id ? `${amt} paid online` : `${amt} paid`;
  if (a.payment_status === "refunded") return `${amt} refunded`;
  return Number(a.amount) > 0 ? `${amt} to be paid at clinic` : "To be confirmed at the clinic";
}

function refundLine(a: Appointment): string {
  const amt = `₹${amountParam(a.amount)}`;
  if (a.payment_status === "refunded") return `${amt} will be refunded to your original payment method`;
  if (a.payment_status === "paid" && a.gateway_payment_id) return `Your refund of ${amt} will be processed by the clinic`;
  return "Not applicable";
}

function paymentId(a: Appointment): string {
  if (a.gateway_payment_id) return a.gateway_payment_id;
  if (a.payment_reference) return a.payment_reference;
  const method = (a.payment_method ?? "").trim();
  return method ? `Paid by ${method.toUpperCase() === "UPI" ? "UPI" : method.toLowerCase()} at the clinic` : "Paid at the clinic";
}

async function loadRefund(a: Appointment): Promise<{ amount: string; reference: string }> {
  const { data } = await admin.from("payments").select("raw_response, amount")
    .eq("appointment_id", a.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const raw = (data?.raw_response ?? {}) as Record<string, unknown>;
  const refundId = typeof raw.id === "string" && raw.id.startsWith("rfnd_") ? raw.id : null;
  const paise = Number(raw.refunded_paise_total);
  const amount = Number.isFinite(paise) && paise > 0 ? amountParam(paise / 100) : amountParam(data?.amount ?? a.amount);
  return { amount, reference: refundId ?? a.gateway_payment_id ?? "Processed" };
}

async function loadClinic(doctorId: string, cache: Map<string, Clinic | null>): Promise<Clinic | null> {
  if (!cache.has(doctorId)) {
    const { data } = await admin.from("profiles").select("full_name, clinic_name, locality, city, slug").eq("id", doctorId).maybeSingle();
    cache.set(doctorId, (data as Clinic | null) ?? null);
  }
  return cache.get(doctorId) ?? null;
}

/** The treating doctor (practitioner), falling back to the clinic owner. "Dr." prefix removed. */
async function loadDoctorName(a: Appointment, clinic: Clinic, cache: Map<string, string | null>): Promise<string> {
  let name: string | null = null;
  if (a.practitioner_id) {
    if (!cache.has(a.practitioner_id)) {
      const { data } = await admin.from("practitioners").select("display_name").eq("id", a.practitioner_id).maybeSingle();
      cache.set(a.practitioner_id, (data?.display_name as string | null) ?? null);
    }
    name = cache.get(a.practitioner_id) ?? null;
  }
  return doctorParam(name?.trim() ? name : clinic.full_name);
}

async function recordLog(logId: string, r: SendResult) {
  const { error } = await admin.from("notification_logs").update({
    status: r.status, provider: r.provider, provider_message_id: r.provider_message_id,
    error_message: r.error_message, sent_at: r.status === "failed" ? null : new Date().toISOString(),
  }).eq("id", logId);
  if (error) console.error("whatsapp-worker: log update failed", { logId, code: error.code, message: error.message });
}

async function finish(
  row: OutboxRow, status: "sent" | "failed" | "skipped" | "retry", lastError: string | null,
  retryIfPossible = false, attempts = row.attempts,
) {
  const retry = status === "retry" || (retryIfPossible && attempts < MAX_ATTEMPTS);
  const update = retry
    ? { status: "pending", last_error: lastError, run_after: new Date(Date.now() + 5 * 60_000 * Math.max(1, attempts)).toISOString() }
    : { status, last_error: lastError, processed_at: new Date().toISOString() };
  const { error } = await admin.from("whatsapp_outbox").update(update).eq("id", row.id);
  if (error) console.error("whatsapp-worker: outbox update failed", { id: row.id, code: error.code, message: error.message });
}
