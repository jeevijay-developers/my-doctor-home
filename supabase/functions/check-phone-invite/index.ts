// Login screen helper: "does this phone have an active MR invite?" - asked only after a login found no account,
// so the screen can say "You've been invited, create your free account" instead of "No account found".
// Rate limited per IP and per phone like check-phone-registration, and the answer is only ever { invited: boolean }:
// never who invited the doctor, when, or anything else about the invite.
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

  let body: { phone?: unknown };
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json(400, { error: "Bad request" });
    body = parsed;
  } catch {
    return json(400, { error: "Bad request" });
  }

  if (typeof body.phone !== "string" || !body.phone.trim()) return json(400, { error: "Missing phone" });
  const phone = normalizePhone(body.phone);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return json(400, { error: "Invalid phone" });

  const ip = clientIp(req);
  const ipLimited = await enforceRateLimit(admin, {
    key: `check-phone-invite:ip:${ip}`,
    limit: 10,
    windowSeconds: 10 * 60,
  });
  if (ipLimited) return ipLimited;

  const phoneLimited = await enforceRateLimit(admin, {
    key: `check-phone-invite:phone:${phone}`,
    limit: 10,
    windowSeconds: 10 * 60,
  });
  if (phoneLimited) return phoneLimited;

  const { data, error } = await admin.rpc("has_active_mr_invite", { _phone: phone });
  if (error) {
    console.error("check-phone-invite: rpc failed", error.message);
    return json(500, { error: "Couldn't check this number right now." });
  }

  return json(200, { invited: data === true });
});
