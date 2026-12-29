// Step 1 of the self-service plan-upgrade flow: Settings/LockedFeatureCard
// "Upgrade" button -> create-order -> checkout -> verify-plan-upgrade-payment.
// PAYMENT_MODE=easebuzz: an Easebuzz order into Doctylia's own account (no split); the browser opens
//   the Easebuzz checkout with the returned access key. PAYMENT_MODE=mock: a test order approved
//   through mock-simulate-payment. Otherwise 503 PAYMENTS_UNAVAILABLE. Mirrors create-payment-order's shape, but writes to
// plan_upgrade_payments (a doctor paying the platform) instead of payments
// (a patient paying a doctor).
import { createClient } from "npm:@supabase/supabase-js@2";
import { isExplicitMockMode, isEasebuzzMode, paymentsUnavailable, mockId, beginPaymentRequest, json } from "../_shared/paymentMode.ts";
import { returnUrl as easebuzzReturnUrl, checkoutPayload, easebuzzConfig, initiatePayment, newTxnId } from "../_shared/easebuzz.ts";
import { safeReturnUrl } from "../_shared/cors.ts";
import { SEATS_RETIRED_CODE, SEATS_RETIRED_MESSAGE, seatsRequested } from "../_shared/seatOrder.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

// Fallback prices in case platform_settings does not have keys seeded yet.
const FALLBACK_TIER_PRICES: Record<string, number> = { pro: 1499, premium: 3999 };
// Annual (12 months, paid once). Superadmin edits these in platform_settings.
const FALLBACK_ANNUAL_PRICES: Record<string, number> = { pro: 18000, premium: 25000 };

const COUPON_MESSAGES: Record<string, string> = {
  COUPON_INVALID: "That code isn't valid.",
  COUPON_NOT_STARTED: "That offer hasn't started yet.",
  COUPON_EXPIRED: "That offer has expired.",
  COUPON_NOT_ELIGIBLE: "That code doesn't apply to this plan or billing period.",
  COUPON_NOT_NEW: "That code is for first-time subscribers only.",
  COUPON_EXHAUSTED: "That offer has reached its limit.",
  COUPON_USED: "You have already used that code.",
  COUPON_NO_EFFECT: "That code gives no discount on this plan.",
  COUPON_RATE_LIMITED: "Too many wrong codes. Please try again in 15 minutes.",
  COUPON_NOT_ALLOWED: "Codes can't be used with a custom plan price.",
};

Deno.serve(async (req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  // Fail closed: an upgrade grants a real tier, so payments must be switched on on purpose.
  const mock = isExplicitMockMode();
  const easebuzz = !mock && isEasebuzzMode();
  if (!mock && !easebuzz) return paymentsUnavailable();

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json(401, { error: "Missing authorization" });
  const scoped = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: claims } = await scoped.auth.getClaims(authHeader.slice(7));
  const uid = claims?.claims?.sub as string | undefined;
  if (!uid) return json(401, { error: "Invalid token" });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }
  const targetTier = body?.target_tier;
  if (targetTier !== "pro" && targetTier !== "premium") {
    return json(400, { error: "target_tier must be 'pro' or 'premium'" });
  }

  // 'monthly' (default, also when absent) or 'annual'. Anything else is refused, never guessed.
  const billingPeriod = body?.billing_period === undefined || body?.billing_period === null ? "monthly" : body.billing_period;
  if (billingPeriod !== "monthly" && billingPeriod !== "annual") {
    return json(400, { error: "billing_period must be 'monthly' or 'annual'" });
  }
  const annual = billingPeriod === "annual";

  // Optional coupon code. Whether it is valid is decided in SQL (price_plan_order), never here.
  let couponCode: string | null = null;
  if (body?.coupon_code !== undefined && body?.coupon_code !== null) {
    if (typeof body.coupon_code !== "string") return json(400, { error: "coupon_code must be text" });
    const trimmed = body.coupon_code.trim();
    if (trimmed.length > 32) return json(400, { error: "coupon_code is too long" });
    couponCode = trimmed || null;
  }

  // Extra doctor seats are retired (Premium includes multiple doctors): a request that carries seats is
  // refused loudly, never ignored. The order amount below is the plan price only.
  if (seatsRequested(body?.seats)) {
    return json(400, { error: SEATS_RETIRED_MESSAGE, code: SEATS_RETIRED_CODE });
  }

  // Fetch dynamic default prices from platform_settings
  const { data: pricingRows } = await admin
    .from("platform_settings")
    .select("key, value")
    .in("key", ["pro_default_price", "premium_default_price", "pro_annual_price", "premium_annual_price"]);

  const tierPrices: Record<string, number> = { ...FALLBACK_TIER_PRICES };
  const annualPrices: Record<string, number> = { ...FALLBACK_ANNUAL_PRICES };
  for (const row of pricingRows ?? []) {
    if (row.key === "pro_default_price" && row.value != null) {
      tierPrices.pro = Number(row.value);
    } else if (row.key === "premium_default_price" && row.value != null) {
      tierPrices.premium = Number(row.value);
    } else if (row.key === "pro_annual_price" && row.value != null) {
      annualPrices.pro = Number(row.value);
    } else if (row.key === "premium_annual_price" && row.value != null) {
      annualPrices.premium = Number(row.value);
    }
  }

  // Resolve the caller to a doctor: either they ARE the doctor (uid matches
  // a profiles row), or they're an active staff member acting on behalf of
  // one (mirrors staff_doctor_id() at the SQL level) — either way the
  // resulting doctor_id is who actually gets upgraded and who actually pays.
  const { data: ownProfile } = await admin.from("profiles").select("id, plan_tier, plan_status, custom_plan_price, full_name, phone").eq("id", uid).maybeSingle();
  let payer: { name: string | null; phone: string | null } = { name: null, phone: null };
  let doctorId: string;
  let fromTier: string;
  let planStatus: string | null;
  let customPrice: number | null = null;
  if (ownProfile) {
    doctorId = ownProfile.id;
    fromTier = ownProfile.plan_tier || "free";
    planStatus = ownProfile.plan_status ?? null;
    customPrice = ownProfile.custom_plan_price != null ? Number(ownProfile.custom_plan_price) : null;
    payer = { name: ownProfile.full_name ?? null, phone: ownProfile.phone ?? null };
  } else {
    const { data: staffRow } = await admin
      .from("staff_members").select("doctor_id, status, permissions").eq("id", uid).maybeSingle();
    if (!staffRow || staffRow.status !== "active") return json(403, { error: "Not authorized" });
    // Spending the doctor's money needs the explicit billing permission.
    if ((staffRow.permissions as Record<string, boolean> | null)?.["billing.manage"] !== true) {
      return json(403, { error: "You don't have permission to manage billing" });
    }
    const { data: doctorProfile } = await admin.from("profiles").select("id, plan_tier, plan_status, custom_plan_price, full_name, phone").eq("id", staffRow.doctor_id).maybeSingle();
    if (!doctorProfile) return json(404, { error: "Doctor not found" });
    doctorId = doctorProfile.id;
    fromTier = doctorProfile.plan_tier || "free";
    planStatus = doctorProfile.plan_status ?? null;
    customPrice = doctorProfile.custom_plan_price != null ? Number(doctorProfile.custom_plan_price) : null;
    payer = { name: doctorProfile.full_name ?? null, phone: doctorProfile.phone ?? null };
  }

  // 'cancelled' is how Superadmin suspends an account; paying must not lift it.
  if (planStatus === "cancelled") {
    return json(403, { error: "This account is suspended. Please contact support." });
  }

  // One scheduled plan at a time: a second purchase would replace the first
  // and leave that payment paid-for but unused.
  const { data: existingPending } = await admin.from("pending_plans").select("id").eq("doctor_id", doctorId).limit(1);
  if (existingPending && existingPending.length > 0) {
    return json(409, { error: "You already have a plan scheduled. Cancel it from Settings before buying another." });
  }

  let amountRupees = annual ? annualPrices[targetTier] : tierPrices[targetTier];
  if (!annual && customPrice != null && (fromTier === targetTier || ((fromTier === "free" || fromTier === "trial") && targetTier === "pro"))) {
    amountRupees = customPrice;
  }

  // An approved custom plan (Superadmin → Plan Requests) outranks the manual
  // per-doctor price, but only for the tier it was approved on. The price is
  // read here, server-side, at order creation — never taken from the client.
  const { data: customPlan } = await admin
    .from("doctor_custom_plans")
    .select("base_tier, monthly_price, valid_from, valid_until, status")
    .eq("doctor_id", doctorId)
    .eq("status", "active")
    .maybeSingle();
  const customPlanApplies =
    !!customPlan &&
    customPlan.base_tier === targetTier &&
    new Date(customPlan.valid_from) <= new Date() &&
    (!customPlan.valid_until || new Date(customPlan.valid_until) > new Date());
  if (customPlanApplies && !annual) {
    amountRupees = Number(customPlan!.monthly_price);
  }
  // Custom prices (an approved custom plan, or a per-doctor price) are monthly prices:
  // annual is only sold at the standard annual price.
  const manualPriceApplies = customPrice != null && (fromTier === targetTier || ((fromTier === "free" || fromTier === "trial") && targetTier === "pro"));
  if (annual && (customPlanApplies || manualPriceApplies)) {
    return json(409, { error: "Annual billing is not available with a custom price. Choose monthly billing.", code: "ANNUAL_NOT_AVAILABLE_FOR_CUSTOM_PRICE" });
  }
  // Garbage settings (NaN / negative / zero) must not become a free or broken order.
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) {
    console.error("create-plan-upgrade-order: invalid price", { doctorId, targetTier, amountRupees });
    return json(500, { error: "Pricing is not configured correctly. Please contact support." });
  }
  const amountPaise = Math.round(amountRupees * 100);

  const orderId = easebuzz ? newTxnId("DYP") : mockId("order");
  const returnUrl = safeReturnUrl(body?.return_url);
  const rawBase = easebuzz
    ? { gateway: "easebuzz", env: easebuzzConfig()!.env, order_id: orderId, return_url: returnUrl }
    : { mock: true, order_id: orderId };
  const { data: paymentRow, error: insErr } = await admin.from("plan_upgrade_payments").insert({
    doctor_id: doctorId,
    from_tier: fromTier,
    target_tier: targetTier,
    amount: amountRupees,
    currency: "INR",
    status: "created",
    billing_period: billingPeriod,
    razorpay_order_id: orderId,
    raw_response: { ...rawBase, amount: amountPaise },
    is_mock: !easebuzz,
    gateway: easebuzz ? "easebuzz" : "mock",
  }).select("id").single();
  if (insErr) return json(500, { error: insErr.message });

  // The order above carries the list price. Discounts (coupon, sale, referral reward) are decided and
  // reserved in SQL; custom and per-doctor prices are negotiated and never discounted.
  const { data: priced, error: priceErr } = await admin.rpc("price_plan_order", {
    _payment_id: paymentRow.id,
    _code: couponCode,
    _discountable: !(customPlanApplies || manualPriceApplies),
  });
  if (priceErr || !priced || priced.ok === false) {
    // Never leave an unpriced order behind: it would be payable at the list price by accident.
    await admin.from("plan_upgrade_payments").delete().eq("id", paymentRow.id);
    if (priceErr || !priced) {
      console.error("create-plan-upgrade-order: price_plan_order failed", priceErr);
      return json(500, { error: "We could not price your order. Please try again." });
    }
    const code = String(priced.code ?? "ORDER_NOT_PRICEABLE");
    return json(409, { error: COUPON_MESSAGES[code] ?? "We could not apply that offer. Please try again.", code });
  }
  const finalRupees = Number(priced.amount);
  if (!Number.isFinite(finalRupees) || finalRupees <= 0) {
    await admin.from("plan_upgrade_payments").delete().eq("id", paymentRow.id);
    return json(500, { error: "Pricing is not configured correctly. Please contact support." });
  }
  const finalPaise = Math.round(finalRupees * 100);
  if (finalPaise !== amountPaise) {
    await admin.from("plan_upgrade_payments")
      .update({ raw_response: { ...rawBase, amount: finalPaise } })
      .eq("id", paymentRow.id);
  }

  let checkout: ReturnType<typeof checkoutPayload> | null = null;
  if (easebuzz) {
    const cfg = easebuzzConfig()!;
    // Easebuzz needs an email: the doctor's login email when there is one.
    let email = "";
    try {
      const { data: u } = await admin.auth.admin.getUserById(doctorId);
      email = u?.user?.email ?? "";
    } catch {
      // fall back to the Doctylia mailbox (cleanEmail)
    }
    const started = await initiatePayment(cfg, {
      txnid: orderId,
      amountPaise: finalPaise,
      productinfo: `Doctylia ${targetTier} ${billingPeriod} plan`,
      firstname: payer.name || "Doctor",
      email,
      phone: payer.phone || "",
      surl: easebuzzReturnUrl(),
      furl: easebuzzReturnUrl(),
      udf1: "plan",
      udf2: paymentRow.id,
    });
    if (!started.ok) {
      console.error("create-plan-upgrade-order: easebuzz initiate failed", { paymentId: paymentRow.id, error: started.error });
      // Kept as 'failed' (never deleted): the doctor's next order takes over any reserved discount
      // (only the newest unpaid order keeps one), and Easebuzz has no payment for this txnid, so it
      // can never be applied.
      await admin.from("plan_upgrade_payments").update({ status: "failed" }).eq("id", paymentRow.id).eq("status", "created");
      return json(502, { error: "We couldn't start the payment. Please try again in a moment." });
    }
    checkout = checkoutPayload(cfg, started.accessKey);
  }

  return json(200, {
    order_id: orderId,
    amount: finalPaise,
    currency: "INR",
    payment_id: paymentRow.id,
    billing_period: billingPeriod,
    mode: easebuzz ? "easebuzz" : "mock",
    ...(checkout ? { checkout } : {}),
    list_amount: priced.list_amount ?? null,
    discount_amount: priced.discount_amount ?? null,
    discount_source: priced.source ?? null,
    campaign_name: priced.campaign_name ?? null,
  });
});
