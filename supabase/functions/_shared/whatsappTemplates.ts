// The appointment and pharmacy WhatsApp message templates approved in Meta WhatsApp Manager, with the exact order
// of their body variables ({{1}}, {{2}}, ...) and the suffix of their dynamic URL button.
// The preview text mirrors the approved wording; it is what notification_logs.message stores.
//
// Rules for every value (Meta rejects the whole send otherwise): never empty, no new lines
// or tabs, no more than 4 spaces in a row. Never put clinical details (diagnosis, medicines,
// symptoms, notes) in a parameter: links and scheduling details only.
// No Node imports: runs on Deno and is unit-tested by Vitest.

import { stripDrPrefix } from "./checkupDoctor.ts";

export const WHATSAPP_LANGUAGE_CODE = "en";
export const SITE_ORIGIN = "https://doctylia.com";

export type WhatsAppTemplateName =
  | "appointment_booking_received"
  | "appointment_confirmed"
  | "online_consultation_confirmed"
  | "appointment_reminder"
  | "online_consultation_reminder"
  | "appointment_rescheduled"
  | "appointment_cancelled"
  | "queue_turn_alert"
  | "appointment_missed"
  | "payment_received"
  | "payment_refunded"
  | "prescription_ready"
  | "checkup_reminder"
  | "review_request"
  | "pharmacy_batch_recall"
  | "pharmacy_bill_generated"
  | "pharmacy_payment_due"
  | "pharmacy_payment_received"
  | "pharmacy_return_processed";

type TemplateDef = {
  params: number;
  hasButton: boolean;
  preview: (p: string[]) => string;
  /** The name it was approved under in WhatsApp Manager, when that differs from ours. */
  metaName?: string;
};

export const WHATSAPP_TEMPLATES: Record<WhatsAppTemplateName, TemplateDef> = {
  appointment_booking_received: {
    params: 6, hasButton: true, metaName: "doctylia_appointment_request",
    preview: (p) => `Hello ${p[0]}, we have received your appointment request with Dr. ${p[1]} at ${p[2]}.\n\nDate: ${p[3]}\nTime: ${p[4]}\nToken number: ${p[5]}\n\nThe clinic will confirm your appointment shortly.`,
  },
  appointment_confirmed: {
    params: 7, hasButton: true, metaName: "doctylia_appointment_confirmed",
    preview: (p) => `Hello ${p[0]}, your appointment with Dr. ${p[1]} is confirmed.\n\nClinic: ${p[2]}\nDate: ${p[3]}\nTime: ${p[4]}\nToken number: ${p[5]}\nPayment: ${p[6]}\n\nPlease arrive 10 minutes before your time. Use the button below to view, reschedule or cancel your appointment.`,
  },
  online_consultation_confirmed: {
    params: 6, hasButton: false,
    preview: (p) => `Hello ${p[0]}, your online video consultation with Dr. ${p[1]} is confirmed.\n\nDate: ${p[2]}\nTime: ${p[3]}\nToken number: ${p[4]}\nJoin link: ${p[5]}\n\nPlease join a few minutes early from a quiet place with a stable internet connection.`,
  },
  appointment_reminder: {
    params: 6, hasButton: true,
    preview: (p) => `Hello ${p[0]}, this is a reminder of your appointment with Dr. ${p[1]} on ${p[2]} at ${p[3]}.\n\nClinic: ${p[4]}\nToken number: ${p[5]}\n\nPlease arrive on time. If you cannot make it, you can reschedule or cancel using the button below.`,
  },
  online_consultation_reminder: {
    params: 5, hasButton: false,
    preview: (p) => `Hello ${p[0]}, your online consultation with Dr. ${p[1]} starts on ${p[2]} at ${p[3]}.\n\nJoin link: ${p[4]}\n\nPlease keep your phone or laptop ready with camera and microphone turned on.`,
  },
  appointment_rescheduled: {
    // Approved without a button.
    params: 5, hasButton: false,
    preview: (p) => `Hello ${p[0]}, your appointment with Dr. ${p[1]} has been rescheduled.\n\nNew date: ${p[2]}\nNew time: ${p[3]}\nToken number: ${p[4]}\nThanks..`,
  },
  appointment_cancelled: {
    params: 5, hasButton: true,
    preview: (p) => `Hello ${p[0]}, your appointment with Dr. ${p[1]} on ${p[2]} at ${p[3]} has been cancelled.\n\nRefund: ${p[4]}\n\nYou can book a new appointment anytime using the button below.`,
  },
  queue_turn_alert: {
    params: 4, hasButton: true,
    preview: (p) => `Hello ${p[0]}, your turn with Dr. ${p[1]} is coming up soon.\n\nYour token: ${p[2]}\nPatients ahead of you: ${p[3]}\n\nPlease be present at the clinic reception. You can track the live queue using the button below.`,
  },
  appointment_missed: {
    params: 3, hasButton: true,
    preview: (p) => `Hello ${p[0]}, we missed you at your appointment with Dr. ${p[1]} on ${p[2]}.\n\nIf you still need a consultation, you can book a new appointment using the button below.`,
  },
  payment_received: {
    params: 5, hasButton: true,
    preview: (p) => `Hello ${p[0]}, we have received your payment of ₹${p[1]} for your appointment with Dr. ${p[2]} on ${p[3]}.\n\nPayment ID: ${p[4]}\n\nYou can download your receipt using the button below.`,
  },
  payment_refunded: {
    params: 4, hasButton: false,
    preview: (p) => `Hello ${p[0]}, your refund of ₹${p[1]} for the appointment with Dr. ${p[2]} has been processed.\n\nRefund reference: ${p[3]}\n\nThe amount will reach your original payment method within 5-7 working days, depending on your bank.`,
  },
  prescription_ready: {
    params: 3, hasButton: true,
    preview: (p) => `Hello ${p[0]}, your prescription from Dr. ${p[1]} for your visit on ${p[2]} has been shared with you by the clinic.\n\nTap the button below to view or download your prescription anytime.`,
  },
  checkup_reminder: {
    params: 3, hasButton: true,
    preview: (p) => `Hello ${p[0]}, your regular checkup with Dr. ${p[1]} is due on ${p[2]}.\n\nPlease book your appointment at a time that suits you using the button below.`,
  },
  review_request: {
    params: 2, hasButton: true,
    preview: (p) => `Hello ${p[0]}, thank you for visiting Dr. ${p[1]}. We hope you are feeling better.\n\nWould you take a minute to share your experience? Your feedback helps other patients find the right care.`,
  },
  pharmacy_batch_recall: {
    // Needs Meta approval (ops task). No medicine or batch name in the body by design: staff
    // explain the details by phone. Parameters: [patient, clinic name], no button.
    params: 2, hasButton: false,
    preview: (p) => `Hello ${p[0]}, this is ${p[1]}. We would like to speak with you about a recent purchase from our pharmacy. Please call the clinic at your earliest convenience. Thank you.`,
  },
  // Pharmacy bills and payments: amounts and bill numbers only, never medicine names.
  pharmacy_bill_generated: {
    // [patient, clinic, bill no, amount, date, payment status]
    params: 6, hasButton: false,
    preview: (p) => `Hello ${p[0]}, thank you for your purchase at ${p[1]}.\n\nBill no: ${p[2]}\nAmount: ₹${p[3]}\nDate: ${p[4]}\nPayment status: ${p[5]}\n\nPlease keep this message for your records. For any questions about your bill, please contact the pharmacy.`,
  },
  pharmacy_payment_due: {
    // [patient, clinic, pending amount, pending bills, oldest bill date]
    params: 5, hasButton: false,
    preview: (p) => `Hello ${p[0]}, this is a reminder from ${p[1]}.\n\nPending balance: ₹${p[2]}\nPending bills: ${p[3]}\nOldest bill date: ${p[4]}\n\nPlease clear the balance at your next visit or contact the pharmacy for payment options. Thank you.`,
  },
  pharmacy_payment_received: {
    // [patient, amount, clinic, date, payment mode, bills cleared]
    params: 6, hasButton: false,
    preview: (p) => `Hello ${p[0]}, we have received your payment of ₹${p[1]} at ${p[2]} on ${p[3]}.\n\nPayment mode: ${p[4]}\nBills cleared: ${p[5]}\n\nThank you for your payment.`,
  },
  pharmacy_return_processed: {
    // [patient, bill no, clinic, date, refund amount]
    params: 5, hasButton: false,
    preview: (p) => `Hello ${p[0]}, your return against bill ${p[1]} at ${p[2]} has been processed on ${p[3]}.\n\nRefund amount: ₹${p[4]}\n\nIf you have any questions, please contact the pharmacy. Thank you.`,
  },
};

export function isWhatsAppTemplateName(v: unknown): v is WhatsAppTemplateName {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(WHATSAPP_TEMPLATES, v);
}

/** A template parameter Meta accepts: trimmed, single line, short, never empty. */
export function safeParam(value: unknown, fallback: string): string {
  const clean = (v: unknown) =>
    (v == null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 300);
  return clean(value) || clean(fallback) || "-";
}

/** False for templates that are not about an appointment (the worker then skips the appointment lookup). */
export function templateNeedsAppointment(name: WhatsAppTemplateName): boolean {
  return !name.startsWith("pharmacy_");
}

/** Clinic name as the pharmacy templates print it ("at {{n}}"): clinic name, else owner name. */
export function clinicParam(clinicName: string | null | undefined, ownerName: string | null | undefined): string {
  const clinic = (clinicName ?? "").trim();
  return clinic ? safeParam(clinic, "our pharmacy") : safeParam(ownerName, "our pharmacy");
}

const PAYMENT_MODE: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", online: "Online" };

/** "upi" -> "UPI"; several modes -> "UPI, Cash"; none known -> "Paid at the pharmacy". */
export function paymentModeParam(methods: Array<string | null | undefined>): string {
  const labels = [...new Set(methods.map((m) => PAYMENT_MODE[(m ?? "").trim().toLowerCase()]).filter(Boolean))];
  return labels.length ? labels.join(", ") : "Paid at the pharmacy";
}

/** Doctor name as the templates print it after "Dr.". */
export function doctorParam(name: string | null | undefined): string {
  return safeParam(stripDrPrefix(name ?? ""), "your doctor");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-28" (or an ISO timestamp, read in IST) -> "28 Nov 2026". */
export function formatDateLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let y: number, m: number, d: number;
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (plain) {
    [y, m, d] = [Number(plain[1]), Number(plain[2]), Number(plain[3])];
  } else {
    const t = Date.parse(raw);
    if (Number.isNaN(t)) return null;
    const ist = new Date(t + 330 * 60_000);
    [y, m, d] = [ist.getUTCFullYear(), ist.getUTCMonth() + 1, ist.getUTCDate()];
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "09:00", "09:00:00", "9:00 am", "10:00 AM" -> "9:00 AM" / "10:00 AM". */
export function formatTimeLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([AaPp][Mm])?\s*$/.exec(raw);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2];
  const suffix = m[3]?.toUpperCase();
  if (suffix) {
    if (h < 1 || h > 12) return null;
    return `${h}:${min} ${suffix}`;
  }
  if (h > 23) return null;
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ampm}`;
}

/** Rupee amount without the symbol (templates print ₹ themselves): 500 -> "500", 499.5 -> "499.50". */
export function amountParam(amount: number | string | null | undefined): string {
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) return "0";
  return Number.isInteger(n) ? n.toLocaleString("en-IN") : n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Digits-only international number for the Cloud API "to" field, or null.
 * Mirrors whatsappNumber() in src/lib/prescriptionShare.ts (+ normalizeIndianPhone).
 */
export function whatsappRecipient(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  const all = raw.replace(/\D/g, "");
  return raw.trim().startsWith("+") && all.length >= 8 && all.length <= 15 ? all : null;
}

/** Button suffix for https://doctylia.com/dr/{{1}}: the manage page (token only, the patient types the phone). */
export function manageSuffix(slug: string, token: string | null | undefined): string {
  const t = (token ?? "").trim();
  return t ? `${slug}/manage?token=${encodeURIComponent(t)}` : `${slug}/manage`;
}

export type BuiltTemplate = {
  templateName: WhatsAppTemplateName;
  /** The name to send to Meta (differs from templateName for the renamed approvals). */
  metaTemplateName: string;
  languageCode: string;
  bodyParams: string[];
  buttonUrlParam: string | null;
  /** Rendered text for notification_logs.message. Never contains the button URL. */
  preview: string;
};

export function buildTemplate(
  templateName: WhatsAppTemplateName,
  bodyParams: string[],
  buttonUrlParam: string | null,
): BuiltTemplate {
  const def = WHATSAPP_TEMPLATES[templateName];
  if (bodyParams.length !== def.params) {
    throw new Error(`${templateName} needs ${def.params} body parameters, got ${bodyParams.length}`);
  }
  const params = bodyParams.map((p) => safeParam(p, "-"));
  let button: string | null = null;
  if (def.hasButton) {
    button = (buttonUrlParam ?? "").trim();
    if (!button) throw new Error(`${templateName} needs a button URL parameter`);
  }
  return {
    templateName, metaTemplateName: def.metaName ?? templateName, languageCode: WHATSAPP_LANGUAGE_CODE,
    bodyParams: params, buttonUrlParam: button, preview: def.preview(params),
  };
}

/** #13 checkup_reminder: [patient, doctor, checkup date], button -> the clinic's booking page. */
export function buildCheckupReminder(patientName: string | null, doctorName: string | null, checkupDate: string, slug: string): BuiltTemplate {
  return buildTemplate(
    "checkup_reminder",
    [safeParam(patientName, "Patient"), doctorParam(doctorName), formatDateLabel(checkupDate) ?? "your next visit"],
    slug,
  );
}

/**
 * #12 prescription_ready: [patient, doctor, visit date], button -> https://doctylia.com/rx/{{1}}.
 * The raw share token goes only into the button parameter, never into the preview text.
 */
export function buildPrescriptionReady(patientName: string | null, doctorName: string | null, visitDate: string | null, shareToken: string): BuiltTemplate {
  return buildTemplate(
    "prescription_ready",
    [safeParam(patientName, "Patient"), doctorParam(doctorName), formatDateLabel(visitDate) ?? "your recent visit"],
    shareToken,
  );
}

/** pharmacy_batch_recall: [patient, clinic name], no button. No medicine/batch detail by design. */
export function buildPharmacyBatchRecall(patientName: string | null, clinicName: string | null): BuiltTemplate {
  return buildTemplate(
    "pharmacy_batch_recall",
    [safeParam(patientName, "Patient"), safeParam(clinicName, "the clinic")],
    null,
  );
}

/** pharmacy_bill_generated: [patient, clinic, bill no, amount, date, "Paid" / "Due"]. */
export function buildPharmacyBill(
  patientName: string | null, clinic: string, billNo: string | null, amount: number, saleDate: string, paid: boolean,
): BuiltTemplate {
  return buildTemplate(
    "pharmacy_bill_generated",
    [safeParam(patientName, "Patient"), clinic, safeParam(billNo, "See your printed bill"), amountParam(amount),
      formatDateLabel(saleDate) ?? "today", paid ? "Paid" : "Due"],
    null,
  );
}

/** pharmacy_payment_due: [patient, clinic, pending amount, pending bills, oldest bill date]. */
export function buildPharmacyPaymentDue(
  patientName: string | null, clinic: string, amount: number, bills: number, oldestDate: string,
): BuiltTemplate {
  return buildTemplate(
    "pharmacy_payment_due",
    [safeParam(patientName, "Patient"), clinic, amountParam(amount), String(bills), formatDateLabel(oldestDate) ?? "-"],
    null,
  );
}

/** pharmacy_payment_received: [patient, amount, clinic, date, payment mode, bills cleared]. */
export function buildPharmacyPaymentReceived(
  patientName: string | null, amount: number, clinic: string, paidAt: string, mode: string, bills: number,
): BuiltTemplate {
  return buildTemplate(
    "pharmacy_payment_received",
    [safeParam(patientName, "Patient"), amountParam(amount), clinic, formatDateLabel(paidAt) ?? "today", mode, String(bills)],
    null,
  );
}

/** pharmacy_return_processed: [patient, bill no, clinic, date, refund amount]. */
export function buildPharmacyReturn(
  patientName: string | null, billNo: string | null, clinic: string, processedAt: string, refund: number,
): BuiltTemplate {
  return buildTemplate(
    "pharmacy_return_processed",
    [safeParam(patientName, "Patient"), safeParam(billNo, "your recent bill"), clinic, formatDateLabel(processedAt) ?? "today", amountParam(refund)],
    null,
  );
}
