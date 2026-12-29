// Turns a VERIFIED booking payment into an appointment. Shared by verify-payment (the patient's
// browser, after checkout) and easebuzz-callback (Easebuzz's surl/furl redirect and webhook), so a
// patient who closes the tab after paying still gets the appointment, and both paths run the very
// same rules. Callers must have verified the payment with the gateway BEFORE calling this.
//
// Safety rules (unchanged from the original verify-payment):
// - an atomic claim (status IN created/failed/captured AND razorpay_signature IS NULL) means only
//   one caller ever inserts the appointment; a caller that loses the race waits briefly for the
//   winner and answers with the same appointment, so a double click or a webhook arriving at the
//   same moment never shows the patient a false failure;
// - if the appointment cannot be created (slot gone, doctor unavailable), the payment is flagged
//   needs_refund and the clinic owner is notified;
// - no invoice here: the appointments trigger creates it once the visit is completed AND paid.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export type SettleOutcome = { status: number; body: Record<string, unknown> };

export type BookingPaymentRow = {
  id: string;
  doctor_id: string;
  service_id: string | null;
  amount: number | string;
  status: string;
  razorpay_order_id: string;
  razorpay_signature: string | null;
  appointment_id: string | null;
  pending_booking: unknown;
  is_mock: boolean;
  gateway: string | null;
};

export const BOOKING_PAYMENT_COLUMNS =
  "id, doctor_id, service_id, amount, status, razorpay_order_id, razorpay_signature, appointment_id, pending_booking, is_mock, gateway";

type PendingBooking = {
  doctor_id: string; patient_name: string; patient_phone: string;
  patient_age?: number | null; patient_gender?: string | null;
  patient_email?: string | null; service_id?: string | null; service_name: string;
  appointment_type: "clinic" | "online"; date: string;
  time_slot: string; amount: number; chief_complaint?: string | null;
  practitioner_id?: string | null;
};

/** True when this row may still be turned into an appointment. */
export function isBookingClaimable(p: Pick<BookingPaymentRow, "status" | "appointment_id" | "razorpay_signature">): boolean {
  return p.status === "created" || p.status === "failed" ||
    (p.status === "captured" && !p.appointment_id && !p.razorpay_signature);
}

export function isBookingSettled(p: Pick<BookingPaymentRow, "status" | "appointment_id">): boolean {
  return p.status === "captured" && !!p.appointment_id;
}

function paymentSummary(payment: BookingPaymentRow, gatewayPaymentId: string, amount: number) {
  return {
    id: payment.id,
    service_id: payment.service_id ?? null,
    razorpay_payment_id: gatewayPaymentId,
    razorpay_order_id: payment.razorpay_order_id,
    amount,
    commission_percent: 0,
    commission_amount: 0,
    doctor_share: amount,
    is_mock: payment.is_mock,
    gateway: payment.gateway ?? (payment.is_mock ? "mock" : null),
  };
}

async function settledAnswer(admin: SupabaseClient, payment: BookingPaymentRow, appointmentId: string, gatewayPaymentId: string): Promise<SettleOutcome> {
  const { data: appt } = await admin
    .from("appointments")
    .select("id, token_number, status, payment_status, created_at")
    .eq("id", appointmentId)
    .maybeSingle();
  return {
    status: 200,
    body: {
      ok: true,
      already_verified: true,
      appointment: appt,
      payment: paymentSummary(payment, gatewayPaymentId, Number(payment.amount)),
    },
  };
}

/**
 * Creates the appointment for a verified payment (idempotent).
 * gatewayPaymentId: the gateway's payment id (Easebuzz easepayid, or the mock pay id).
 * signature: the verified gateway hash/signature (stored; also marks the row as claimed).
 */
export async function settleBookingPayment(
  admin: SupabaseClient,
  payment: BookingPaymentRow,
  opts: { gatewayPaymentId: string; signature: string; gatewayLabel: string; method?: string | null },
): Promise<SettleOutcome> {
  const { gatewayPaymentId, signature } = opts;

  if (isBookingSettled(payment)) {
    return settledAnswer(admin, payment, payment.appointment_id!, gatewayPaymentId);
  }
  if (!isBookingClaimable(payment)) {
    return { status: 409, body: { error: "This payment can no longer be verified" } };
  }

  const booking = payment.pending_booking as PendingBooking | null;
  if (!booking) {
    await admin.from("payments")
      .update({ status: "captured", razorpay_payment_id: gatewayPaymentId, razorpay_signature: signature, needs_refund: true })
      .eq("id", payment.id).in("status", ["created", "failed", "captured"]).is("razorpay_signature", null);
    console.error("settleBookingPayment: payment captured but pending_booking missing for", payment.id);
    return { status: 500, body: { error: "Payment captured but booking details were lost — please contact support with your payment ID." } };
  }

  // Atomic claim: only the request that flips the row inserts the appointment.
  const { data: claimed, error: claimErr } = await admin
    .from("payments")
    .update({ status: "captured", razorpay_payment_id: gatewayPaymentId, razorpay_signature: signature, ...(opts.method ? { method: opts.method } : {}) })
    .eq("id", payment.id)
    .in("status", ["created", "failed", "captured"])
    .is("razorpay_signature", null)
    .select("id");
  if (claimErr) return { status: 500, body: { error: "Could not process the payment. Please retry." } };
  if (!claimed || claimed.length === 0) {
    // Another caller (the webhook, a second tab) is creating the appointment right now: wait for it.
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 750));
      const { data: again } = await admin.from("payments").select("appointment_id, needs_refund").eq("id", payment.id).maybeSingle();
      if (again?.appointment_id) return settledAnswer(admin, payment, again.appointment_id, gatewayPaymentId);
      if (again?.needs_refund) {
        return {
          status: 409,
          body: {
            error: "APPOINTMENT_CREATE_FAILED",
            message: "Your payment was received, but this slot is no longer available. Our team will contact you to reschedule or refund.",
            refund_pending: true,
            payment_id: payment.id,
          },
        };
      }
    }
    return { status: 409, body: { error: "This payment is already being processed" } };
  }

  // Unguessable booking token (same alphabet/length as src/lib/bookingToken.ts).
  const TOKEN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const tkn = "T" + Array.from(crypto.getRandomValues(new Uint8Array(7)), (b) => TOKEN_ALPHABET[b % TOKEN_ALPHABET.length]).join("");
  const gross = Number(payment.amount ?? booking.amount ?? 0);

  const { data: appt, error: apptErr } = await admin
    .from("appointments")
    .insert({
      doctor_id: booking.doctor_id,
      practitioner_id: booking.practitioner_id ?? undefined,
      patient_name: booking.patient_name,
      patient_phone: booking.patient_phone,
      patient_age: booking.patient_age ?? null,
      patient_gender: booking.patient_gender ?? null,
      patient_email: booking.patient_email ?? null,
      service_name: booking.service_name,
      appointment_type: booking.appointment_type,
      date: booking.date,
      time_slot: booking.time_slot,
      amount: gross,
      token_number: tkn,
      chief_complaint: booking.chief_complaint ?? null,
      status: "confirmed",
      payment_status: "paid",
      payment_gateway: opts.gatewayLabel,
      gateway_order_id: payment.razorpay_order_id,
      gateway_payment_id: gatewayPaymentId,
      gateway_signature: signature,
    })
    .select("id, token_number, status, payment_status, created_at")
    .single();

  if (apptErr) {
    const { error: refundFlagErr } = await admin.from("payments")
      .update({ status: "captured", razorpay_payment_id: gatewayPaymentId, razorpay_signature: signature, needs_refund: true })
      .eq("id", payment.id);
    if (refundFlagErr) {
      console.error("settleBookingPayment: needs_refund update failed", { paymentId: payment.id, code: refundFlagErr.code, message: refundFlagErr.message });
    }
    const msg = apptErr.message ?? "";
    const doctorUnavailable = ["SEAT_LIMIT", "PRACTITIONER_NOT_BOOKABLE", "PRACTITIONER_REQUIRED", "PRACTITIONER_MISMATCH"].some((c) => msg.includes(c));
    const code = doctorUnavailable ? "DOCTOR_UNAVAILABLE"
      : msg.includes("SLOT_FULL") ? "SLOT_FULL"
      : msg.includes("SLOT_IN_PAST") ? "SLOT_IN_PAST"
      : "APPOINTMENT_CREATE_FAILED";
    console.error("settleBookingPayment: appointment insert failed:", code, msg, { paymentId: payment.id });

    // Tell the clinic owner a paid booking needs a refund or a rebooking. Best effort only.
    try {
      const { error: notifyErr } = await admin.from("notifications").insert({
        doctor_id: booking.doctor_id,
        recipient_user_id: booking.doctor_id,
        source_type: "booking_refund",
        title: "A paid booking needs attention",
        message: "A patient paid but the booking could not be confirmed. Open Billing to refund or rebook.",
      });
      if (notifyErr) {
        console.error("settleBookingPayment: refund notification failed", { paymentId: payment.id, code: notifyErr.code, message: notifyErr.message });
      }
    } catch (e) {
      console.error("settleBookingPayment: refund notification threw", { paymentId: payment.id, error: String(e) });
    }

    return {
      status: 409,
      body: {
        error: code,
        message: doctorUnavailable
          ? "Your payment was received, but this doctor is no longer available for online booking. Our team will contact you to rebook or refund."
          : "Your payment was received, but this slot is no longer available. Our team will contact you to reschedule or refund.",
        refund_pending: true,
        payment_id: payment.id,
      },
    };
  }

  await admin
    .from("payments")
    .update({
      status: "captured",
      transfer_status: "processed",
      razorpay_payment_id: gatewayPaymentId,
      razorpay_signature: signature,
      appointment_id: appt.id,
    })
    .eq("id", payment.id);

  // Doctor ledger (no platform commission: the doctor share is the full amount).
  const month = new Date().toISOString().slice(0, 7);
  const { error: ledgerErr } = await admin.from("doctor_ledger").insert({
    doctor_id: booking.doctor_id,
    payment_id: payment.id,
    appointment_id: appt.id,
    gross_amount: gross,
    commission_percent: 0,
    commission_amount: 0,
    doctor_share: gross,
    month,
    paid: true,
    refunded: false,
  });
  if (ledgerErr && !ledgerErr.message?.includes("duplicate")) {
    console.error("settleBookingPayment: ledger error:", ledgerErr.message);
  }

  return {
    status: 200,
    body: { ok: true, appointment: appt, payment: paymentSummary({ ...payment, service_id: payment.service_id ?? booking.service_id ?? null }, gatewayPaymentId, gross) },
  };
}
