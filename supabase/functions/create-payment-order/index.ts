// Step 1 of the pay-first patient booking flow.
// Patient selects doctor/service/slot -> this function validates everything server-side,
// resolves the authoritative service/consultation price from Postgres and creates the order.
// Doctylia takes no commission: the doctor's share is the full amount.
//
// PAYMENT_MODE=easebuzz: an Easebuzz order (txnid) is created with split_payments sending the full
//   amount to the clinic's Easebuzz split label (doctor_payment_routing). On live keys a clinic with
//   no label cannot take online payments (fail closed: patient money must never land in Doctylia's
//   account by accident). On TEST keys a missing label only skips the split, so the flow can be tried.
//   The browser opens the Easebuzz checkout with the returned access key; verify-payment (or the
//   easebuzz-callback webhook) confirms it with Easebuzz and creates the appointment.
// PAYMENT_MODE=mock: a test order the client approves through mock-simulate-payment.
// Anything else: 503 PAYMENTS_UNAVAILABLE.
//
// Key security rules enforced here:
// - Amount is NEVER trusted from the frontend — resolved from DB (`services` / `website_settings` / `profiles`)
import { createClient } from "npm:@supabase/supabase-js@2";
import { isExplicitMockMode, isEasebuzzMode, paymentsUnavailable, mockId, beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { returnUrl as easebuzzReturnUrl, checkoutPayload, easebuzzConfig, initiatePayment, newTxnId } from "../_shared/easebuzz.ts";
import { safeReturnUrl } from "../_shared/cors.ts";
import { clientIp, enforceRateLimit } from "../_shared/rateLimit.ts";
import {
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
  // Fail closed: payments exist only while PAYMENT_MODE is set on purpose.
  const mock = isExplicitMockMode();
  const easebuzz = !mock && isEasebuzzMode();
  if (!mock && !easebuzz) return paymentsUnavailable();

  const ip = clientIp(req);
  const limited = await enforceRateLimit(admin, {
    key: `create-payment-order:ip:${ip}`,
    limit: 10,
    windowSeconds: 10 * 60,
  });
  if (limited) return limited;

  let booking: Partial<BookingPayload>;
  let returnUrl: string | null = null;
  try {
    const raw = await req.json();
    // Where Easebuzz sends the browser back if its checkout leaves our page (one of our origins only).
    returnUrl = safeReturnUrl(raw?.return_url);
    const { return_url: _ignored, ...rest } = raw ?? {};
    booking = rest;
  } catch {
    return json(400, { error: "Bad request" });
  }

  if (!isValidBooking(booking)) return json(400, { error: "Missing or invalid booking details" });

  // Fetch doctor profile (fee fields)
  const { data: doctor, error: doctorErr } = await admin
    .from("profiles")
    .select("id, plan_status, consultation_fee")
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

  // ---- AMOUNT IN INTEGER PAISE (no platform commission) ----
  const grossPaise = Math.round(serverPrice * 100);
  const grossAmount = grossPaise / 100;

  if (easebuzz) {
    const cfg = easebuzzConfig()!;

    // Split: the full amount goes to the clinic's own Easebuzz settlement label.
    const { data: routing, error: routingErr } = await admin
      .from("doctor_payment_routing")
      .select("easebuzz_split_label")
      .eq("doctor_id", booking.doctor_id)
      .maybeSingle();
    if (routingErr) return json(500, { error: "Could not prepare the payment. Please try again." });
    const splitLabel = routing?.easebuzz_split_label ?? null;
    if (!splitLabel && cfg.env === "prod") {
      return json(400, {
        error: "ONLINE_PAYMENT_NOT_SET_UP",
        message: "Online payment is not set up for this clinic yet. Please book and pay at the clinic, or call the clinic.",
      });
    }
    const split = splitLabel ? { [splitLabel]: Number((grossPaise / 100).toFixed(2)) } : null;

    const txnid = newTxnId("DYB");
    const { data: paymentRow, error: insErr } = await admin.from("payments").insert({
      doctor_id: booking.doctor_id,
      appointment_id: null,
      service_id: serviceRow?.id ?? null,
      razorpay_order_id: txnid,
      amount: grossAmount,
      commission_percent: 0,
      commission_amount: 0,
      doctor_share: grossAmount,
      currency: "INR",
      status: "created",
      transfer_status: split ? "split" : "pending",
      raw_response: {
        gateway: "easebuzz",
        env: cfg.env,
        order_id: txnid,
        amount: grossPaise,
        split,
        return_url: returnUrl,
      },
      pending_booking: authoritativeBooking,
      is_mock: false,
      gateway: "easebuzz",
    }).select("id").single();
    if (insErr) return json(500, { error: insErr.message });

    const started = await initiatePayment(cfg, {
      txnid,
      amountPaise: grossPaise,
      productinfo: "Doctor appointment",
      firstname: booking.patient_name!,
      email: booking.patient_email ?? "",
      phone: booking.patient_phone!,
      surl: easebuzzReturnUrl(),
      furl: easebuzzReturnUrl(),
      udf1: "booking",
      udf2: paymentRow.id,
      split,
    });
    if (!started.ok) {
      console.error("create-payment-order: easebuzz initiate failed", { paymentId: paymentRow.id, error: started.error });
      await admin.from("payments").delete().eq("id", paymentRow.id).eq("status", "created");
      return json(502, { error: "We couldn't start the payment. Please try again in a moment." });
    }

    return json(200, {
      order_id: txnid,
      amount: grossPaise,
      currency: "INR",
      payment_id: paymentRow.id,
      mode: "easebuzz",
      checkout: checkoutPayload(cfg, started.accessKey),
    });
  }

  // ---- TEST ORDER (no gateway) ----
  const orderId = mockId("order");

  const { data: paymentRow, error: insErr } = await admin.from("payments").insert({
    doctor_id: booking.doctor_id,
    appointment_id: null,
    service_id: serviceRow?.id ?? null,
    razorpay_order_id: orderId,
    amount: grossAmount,
    commission_percent: 0,
    commission_amount: 0,
    doctor_share: grossAmount,
    currency: "INR",
    status: "created",
    transfer_status: "pending",
    raw_response: {
      mock: true,
      order_id: orderId,
      amount: grossPaise,
      commission_percent: 0,
      commission_paise: 0,
      doctor_net_paise: grossPaise,
    },
    pending_booking: authoritativeBooking,
    is_mock: true,
    gateway: "mock",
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
