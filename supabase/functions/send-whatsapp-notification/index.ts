// Doctor/staff-triggered WhatsApp sends (approved Meta templates only; caller-supplied free
// text is never forwarded to a patient's phone).
//
//   { template_name: "prescription_ready", prescription_id, share_token }
//       Sends #12 prescription_ready right after the clinic clicks "Share on WhatsApp"
//       (create_prescription_share returned share_token). The token must belong to an
//       active share of that prescription that the caller created, so this cannot be used
//       to message arbitrary links. The token goes only into the button URL, never into
//       notification_logs.message. One message per share link (dedupe key).
//
//   { patient_id, is_test?, reminder_id?, checkup_date? }   (default, "Send Test Reminder")
//       Sends #13 checkup_reminder to the patient's saved number.
//
// The scheduled checkup-reminder-worker and whatsapp-notification-worker use the same
// sendWhatsAppTemplate() helper in-process.
import { createClient } from "npm:@supabase/supabase-js@2";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import { sendWhatsAppTemplate, beginNotificationRequest, json } from "../_shared/notificationProviders.ts";
import { buildCheckupReminder, buildPrescriptionReady, whatsappRecipient } from "../_shared/whatsappTemplates.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const preflight = beginNotificationRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json(401, { error: "Missing authorization" });
  const scoped = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: claims } = await scoped.auth.getClaims(authHeader.slice(7));
  const callerId = claims?.claims?.sub as string | undefined;
  if (!callerId) return json(401, { error: "Invalid token" });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }

  if (body?.template_name === "prescription_ready") return sendPrescriptionReady(callerId, body);
  if (body?.template_name && body.template_name !== "checkup_reminder") return json(400, { error: "Unsupported template" });
  return sendCheckupReminder(callerId, body);
});

async function sendPrescriptionReady(callerId: string, body: any): Promise<Response> {
  const prescriptionId = String(body?.prescription_id || "");
  const shareToken = String(body?.share_token || "").trim();
  if (!prescriptionId || !/^[A-Za-z0-9]{16,128}$/.test(shareToken)) return json(400, { error: "prescription_id and share_token are required" });

  const { data: rx } = await admin.from("prescriptions")
    .select("id, doctor_id, practitioner_id, patient_id, patient_name, date").eq("id", prescriptionId).maybeSingle();
  if (!rx) return json(404, { error: "Prescription not found" });

  if (!(await isAuthorizedForDoctor(callerId, rx.doctor_id, "prescriptions.view"))) {
    return json(403, { error: "Not authorized for this prescription" });
  }

  // The token must be the live share this caller just created for this prescription.
  const tokenHash = await sha256Hex(shareToken);
  const { data: share } = await admin.from("prescription_shares")
    .select("id, created_by, expires_at, revoked_at")
    .eq("prescription_id", rx.id).eq("token_hash", tokenHash).maybeSingle();
  if (!share || share.revoked_at || new Date(share.expires_at) < new Date() || share.created_by !== callerId) {
    return json(403, { error: "This share link is not valid" });
  }

  let phone: string | null = null;
  if (rx.patient_id) {
    const { data: p } = await admin.from("patients").select("phone").eq("id", rx.patient_id).eq("doctor_id", rx.doctor_id).maybeSingle();
    phone = p?.phone ?? null;
  }
  const to = whatsappRecipient(phone);
  if (!to) return json(422, { error: "NO_PHONE", message: "No valid WhatsApp number saved for this patient" });

  const dedupeKey = `prescription_ready:${share.id}`;
  const { data: already } = await admin.from("notification_logs").select("*").eq("dedupe_key", dedupeKey).maybeSingle();
  if (already && (already.status === "sent" || already.status === "simulated")) {
    return json(200, { ok: true, status: already.status, already_sent: true, notification: already });
  }

  const limited = await enforceRateLimit(admin, { key: `notify:whatsapp:${rx.doctor_id}`, limit: 60, windowSeconds: 3600 });
  if (limited) return limited;

  const doctorName = await treatingDoctorName(rx.doctor_id, rx.practitioner_id);
  const tpl = buildPrescriptionReady(rx.patient_name, doctorName, rx.date, shareToken);

  let logId = already?.id as string | undefined;
  if (!logId) {
    const { data: log, error: insertErr } = await admin.from("notification_logs").insert({
      // The prescription already references this patient, so linking the log keeps nothing alive.
      patient_id: rx.patient_id, doctor_id: rx.doctor_id, channel: "whatsapp",
      notification_type: "prescription_ready", template_name: "prescription_ready", dedupe_key: dedupeKey,
      recipient: to, message: tpl.preview, status: "pending", is_test: false,
    }).select("id").single();
    if (insertErr || !log) {
      console.error("send-whatsapp-notification: rx log insert failed", { code: insertErr?.code, message: insertErr?.message });
      return json(500, { error: "Could not create notification log" });
    }
    logId = log.id;
  }

  const result = await sendWhatsAppTemplate({ to, ...tpl });
  const { data: updated } = await admin.from("notification_logs").update({
    status: result.status, provider: result.provider, provider_message_id: result.provider_message_id,
    error_message: result.error_message, sent_at: result.status === "failed" ? null : new Date().toISOString(),
  }).eq("id", logId).select("id, status, error_message, created_at").single();

  return json(200, { ok: result.status !== "failed", status: result.status, error: result.error_message, notification: updated });
}

async function sendCheckupReminder(callerId: string, body: any): Promise<Response> {
  const patientId = String(body?.patient_id || "");
  const isTest = body?.is_test === true;
  const reminderId = body?.reminder_id ? String(body.reminder_id) : null;
  if (!patientId) return json(400, { error: "patient_id is required" });

  const { data: patient } = await admin.from("patients").select("id, name, phone, doctor_id").eq("id", patientId).maybeSingle();
  if (!patient) return json(404, { error: "Patient not found" });
  if (!patient.phone) return json(400, { error: "This patient has no phone number on file" });
  const to = whatsappRecipient(patient.phone);
  if (!to) return json(400, { error: "This patient's phone number is not a valid WhatsApp number" });

  const authorized = await isAuthorizedForDoctor(callerId, patient.doctor_id, "patients.medical_records");
  if (!authorized) return json(403, { error: "Not authorized for this patient" });

  // Every call sends a real, billable message to a patient: cap it per doctor (staff share
  // their doctor's budget).
  const limited = await enforceRateLimit(admin, {
    key: `notify:whatsapp:${patient.doctor_id}`,
    limit: 60,
    windowSeconds: 3600,
  });
  if (limited) return limited;

  const { data: doctor } = await admin.from("profiles").select("full_name, slug").eq("id", patient.doctor_id).maybeSingle();
  if (!doctor?.slug) return json(400, { error: "Set up your clinic website address before sending reminders" });

  const checkupDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.checkup_date ?? "")) ? String(body.checkup_date) : "";
  const tpl = buildCheckupReminder(patient.name, doctor.full_name, checkupDate, doctor.slug);

  const { data: log, error: insertErr } = await admin.from("notification_logs").insert({
    patient_id: patient.id, doctor_id: patient.doctor_id, reminder_id: reminderId,
    channel: "whatsapp", notification_type: isTest ? "test_reminder" : "manual", template_name: "checkup_reminder",
    recipient: to, message: tpl.preview, status: "pending", is_test: isTest,
  }).select("*").single();
  if (insertErr || !log) {
    console.error("send-whatsapp-notification: log insert failed", { code: insertErr?.code, message: insertErr?.message });
    return json(500, { error: "Could not create notification log" });
  }

  const result = await sendWhatsAppTemplate({ to, ...tpl });
  const { data: updated } = await admin.from("notification_logs").update({
    status: result.status, provider: result.provider, provider_message_id: result.provider_message_id,
    error_message: result.error_message, sent_at: result.status === "failed" ? null : new Date().toISOString(),
  }).eq("id", log.id).select("*").single();

  return json(200, { ok: true, notification: updated || log });
}

/** The prescribing doctor's name, falling back to the clinic owner's. */
async function treatingDoctorName(doctorId: string, practitionerId: string | null): Promise<string | null> {
  if (practitionerId) {
    const { data } = await admin.from("practitioners").select("display_name").eq("id", practitionerId).eq("doctor_id", doctorId).maybeSingle();
    if (data?.display_name?.trim()) return data.display_name;
  }
  const { data: owner } = await admin.from("profiles").select("full_name").eq("id", doctorId).maybeSingle();
  return owner?.full_name ?? null;
}

async function isAuthorizedForDoctor(callerId: string, doctorId: string, permission: string): Promise<boolean> {
  if (callerId === doctorId) return true;
  const { data: staff } = await admin.from("staff_members").select("doctor_id, status, permissions").eq("id", callerId).maybeSingle();
  return !!(staff && staff.status === "active" && staff.doctor_id === doctorId && (staff.permissions as Record<string, boolean>)?.[permission] === true);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
