// Step 1 of the pay-first patient booking flow.
// Patient selects doctor/service/slot -> this function validates everything server-side,
// resolves the authoritative service/consultation price from Postgres, computes
// the platform commission split in integer paise (bookkeeping only) and creates a
// TEST order. No payment gateway is connected: the order is a mock (is_mock true) that
// the client approves through mock-simulate-payment and confirms with verify-payment.
//
// Key security rules enforced here:
// - Amount is NEVER trusted from the frontend — resolved from DB (`services` / `website_settings` / `profiles`)
// - commission_percent is read from DB — never from client
// - Works ONLY when PAYMENT_MODE=mock is set explicitly; otherwise 503 PAYMENTS_UNAVAILABLE.
import { createClient } from "npm:@supabase/supabase-js@2";
import { isExplicitMockMode, paymentsUnavailable, mockId, beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { clientIp, enforceRateLimit } from "../_shared/rateLimit.ts";
import {
  calculateCommissionSplit,
  isAmountMatchingServerPrice,
  resolveAuthoritativePrice,
  type ServiceRecordForPricing,
} from "../_shared/commissionSplit.ts";
import { resolveBookingPractitioner, serviceOfferedBy } from "../_shared/practitioners.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

type BookingPayload = {
  doctor_id: string;
  patient_name: string;
  patient_phone: string;
  patient_age?: number | null;
  patient_gender?: string | null;
  patient_email?: string | null;
  service_id?: string | null;
  service_name: string;
  appointment_type: "clinic" | "online";
  date: string; // yyyy-MM-dd
  time_slot: string; // HH:mm
  amount: number; // Used only for validation — actual amount is read from DB
  chief_complaint?: string | null;
  // The doctor (practitioner) the patient chose. Optional: a single-doctor clinic omits it and
  // the server picks the only bookable doctor. Always overwritten with the resolved id.
  practitioner_id?: string | null;
};

function isValidBooking(b: Partial<BookingPayload>): b is BookingPayload {
  return Boolean(
    b.doctor_id && b.patient_name && b.patient_phone && b.service_name &&
    (b.appointment_type === "clinic" || b.appointment_type === "online") &&
    b.date && b.time_slot && typeof b.amount === "number" && b.amount > 0,
  );
}

Deno.serve(async (req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  // Fail closed: test payments exist only while PAYMENT_MODE=mock is set on purpose.
  if (!isExplicitMockMode()) return paymentsUnavailable();

  const ip = clientIp(req);
  const limited = await enforceRateLimit(admin, {
    key: `create-payment-order:ip:${ip}`,
    limit: 10,
    windowSeconds: 10 * 60,
  });
  if (limited) return limited;

  let booking: Partial<BookingPayload>;
  try {
    booking = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }

  if (!isValidBooking(booking)) return json(400, { error: "Missing or invalid booking details" });

  // Fetch doctor profile (fee/commission fields)
  const { data: doctor, error: doctorErr } = await admin
    .from("profiles")
    .select("id, plan_status, consultation_fee, commission_percent")
    .eq("id", booking.doctor_id)
    .maybeSingle();
  if (doctorErr) return json(500, { error: doctorErr.message });
  if (!doctor) return json(404, { error: "Doctor not found" });
  if (doctor.plan_status === "cancelled") return json(400, { error: "This clinic is temporarily unavailable" });

  // Which doctor this booking is for (mirrors fill_practitioner + seat limits in the DB).
  const pick = await resolveBookingPractitioner(admin, booking.doctor_id, booking.practitioner_id ?? null);
  if (!pick.ok) return json(pick.status, { error: pick.error });

  // Reject a slot that's already in the past
  // Slots are IST wall-clock times; the Deno runtime is UTC, so the zone must be explicit.
  const apptTs = new Date(`${booking.date}T${booking.time_slot.length === 5 ? booking.time_slot + ":00" : booking.time_slot}+05:30`);
  if (isNaN(apptTs.getTime()) || apptTs < new Date()) {
    return json(400, { error: "SLOT_IN_PAST" });
  }

  // Pre-check slot availability (re-checked atomically at appointment insert)
  const { count: taken } = await admin
    .from("appointments")
    .select("id", { count: "exact", head: true })
    .eq("doctor_id", booking.doctor_id)
    .eq("practitioner_id", pick.id)
    .eq("date", booking.date)
    .eq("time_slot", booking.time_slot)
    .eq("appointment_type", booking.appointment_type)
    .neq("status", "cancelled");
  if ((taken ?? 0) >= 1) return json(409, { error: "SLOT_FULL" });

  // ---- AUTHORITATIVE SERVER-SIDE PRICE LOOKUP ----
  let serviceRow: ServiceRecordForPricing | null = null;
  if (booking.service_id) {
    const { data: svc, error: svcErr } = await admin
      .from("services")
      .select("id, name, price, type, active")
      .eq("id", booking.service_id)
      .eq("doctor_id", booking.doctor_id)
      .eq("active", true)
      .maybeSingle();
    if (svcErr) return json(500, { error: svcErr.message });
    if (!svc) {
      return json(400, {
        error: "INVALID_SERVICE",
        message: "The selected service is not available. Please refresh and try again.",
      });
    }
    // A service mapped to specific doctors cannot be booked (and paid for) with another doctor.
    const { data: mapped, error: mapErr } = await admin
      .from("service_practitioners")
      .select("practitioner_id")
      .eq("service_id", svc.id);
    if (mapErr) return json(500, { error: mapErr.message });
    if (!serviceOfferedBy(mapped, pick.id)) {
      return json(400, {
        error: "INVALID_SERVICE",
        message: "The selected service is not offered by this doctor. Please choose another service or doctor.",
      });
    }
    serviceRow = svc;
  }

  let onlineFee: number | null = null;
  if (!booking.service_id && booking.appointment_type === "online") {
    const { data: ws } = await admin
      .from("website_settings")
      .select("online_fee")
      .eq("doctor_id", booking.doctor_id)
      .maybeSingle();
    onlineFee = ws?.online_fee != null ? Number(ws.online_fee) : null;
  }

  const priceResolution = resolveAuthoritativePrice({
    appointmentType: booking.appointment_type,
    // The chosen doctor's own fee, else the clinic's (as public_booking_price does). A paid
    // service still wins, and an online visit still uses website_settings.online_fee first.
    consultationFee: pick.fee ?? doctor.consultation_fee,
    onlineFee,
    service: serviceRow,
  });

  if (!priceResolution.ok) {
    return json(400, { error: priceResolution.error, message: priceResolution.message });
  }

  const serverPrice = priceResolution.serverPrice;
  if (!isAmountMatchingServerPrice(booking.amount, serverPrice)) {
    return json(400, {
      error: "PAYMENT_AMOUNT_MISMATCH",
      message: "Service price has changed. Please refresh and try again.",
    });
  }

  // Ensure pending_booking stores the authoritative server price & canonical service_name
  const resolvedServiceName = serviceRow?.name || booking.service_name;
  const authoritativeBooking: BookingPayload = {
    ...booking,
    service_id: serviceRow?.id ?? null,
    service_name: resolvedServiceName,
    amount: serverPrice,
    practitioner_id: pick.id,
  };

  // ---- COMMISSION RESOLUTION & INTEGER PAISE MATH ----
  const { data: defaultCommSetting } = await admin
    .from("platform_settings")
    .select("value")
    .eq("key", "default_commission_percent")
    .maybeSingle();

  const split = calculateCommissionSplit(
    serverPrice,
    doctor.commission_percent,
    defaultCommSetting?.value as number | string | null | undefined,
  );

  const {
    commissionPercent: pct,
    grossPaise,
    commissionPaise,
    doctorNetPaise,
    grossAmount,
    commissionAmount,
    doctorShare,
  } = split;

  // ---- TEST ORDER (no gateway) ----
  const orderId = mockId("order");

  const { data: paymentRow, error: insErr } = await admin.from("payments").insert({
    doctor_id: booking.doctor_id,
    appointment_id: null,
    service_id: serviceRow?.id ?? null,
    razorpay_order_id: orderId,
    amount: grossAmount,
    commission_percent: pct,
    commission_amount: commissionAmount,
    doctor_share: doctorShare,
    currency: "INR",
    status: "created",
    transfer_status: "pending",
    raw_response: {
      mock: true,
      order_id: orderId,
      amount: grossPaise,
      commission_percent: pct,
      commission_paise: commissionPaise,
      doctor_net_paise: doctorNetPaise,
    },
    pending_booking: authoritativeBooking,
    is_mock: true,
  }).select("id").single();
  if (insErr) return json(500, { error: insErr.message });

  return json(200, {
    order_id: orderId,
    amount: grossPaise,
    currency: "INR",
    payment_id: paymentRow.id,
    mode: "mock",
  });
});
