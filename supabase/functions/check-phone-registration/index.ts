// Pre-signup check for the /auth MR form: "can this phone register as an MR"
// — called BEFORE an OTP is sent, so a conflicting Doctor/MR/staff/team
// account is caught without wasting an SMS. Rate limited per IP and per
// phone so it can't be used to enumerate which numbers already have an
// account; the response is only ever { allowed: boolean }, never which
// table matched or whose account it is.
import { createClient } from "npm:@supabase/supabase-js@2";
import { bindCorsRequest, corsHeaders, handleCors, type CorsOptions } from "../_shared/cors.ts";
import { clientIp, enforceRateLimit } from "../_shared/rateLimit.ts";

const CORS: CorsOptions = {
  allowHeaders: "authorization, x-client-info, apikey, content-type",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s-]/g, "");
  if (cleaned.startsWith("+")) return cleaned;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  return cleaned;
}

type CheckBody = {
  phone?: unknown;
  account_type?: unknown;
};

Deno.serve(async (req) => {
  bindCorsRequest(req, CORS);
  const preflight = handleCors(req, CORS);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  let body: CheckBody;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json(400, { error: "Bad request" });
    body = parsed;
  } catch {
    return json(400, { error: "Bad request" });
  }

  if (typeof body.phone !== "string" || !body.phone.trim()) {
    return json(400, { error: "Missing phone" });
  }
  if (body.account_type !== "mr" && body.account_type !== "doctor") {
    return json(400, { error: "Invalid account type" });
  }

  const phone = normalizePhone(body.phone);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    return json(400, { error: "Invalid phone" });
  }

  const ip = clientIp(req);
  const ipLimited = await enforceRateLimit(admin, {
    key: `check-phone-registration:ip:${ip}`,
    limit: 5,
    windowSeconds: 10 * 60,
  });
  if (ipLimited) return ipLimited;

  const phoneLimited = await enforceRateLimit(admin, {
    key: `check-phone-registration:phone:${phone}`,
    limit: 10,
    windowSeconds: 10 * 60,
  });
  if (phoneLimited) return phoneLimited;

  const { data, error } = await admin.rpc("check_phone_registration", {
    _phone: phone,
    _intended_account_type: body.account_type,
  });
  if (error) {
    console.error("check-phone-registration: rpc failed", error.message);
    return json(500, { error: "Couldn't verify this number right now. Please try again." });
  }

  return json(200, { allowed: data === true });
});
