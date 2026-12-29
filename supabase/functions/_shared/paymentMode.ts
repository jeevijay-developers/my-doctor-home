// Shared by every payment-related edge function. The edge secret PAYMENT_MODE picks the gateway:
//  - "easebuzz": real payments through Easebuzz (test or live keys, see _shared/easebuzz.ts);
//  - "mock":     TEST payments that approve automatically and move no money;
//  - anything else (or unset): every payment function answers 503 PAYMENTS_UNAVAILABLE
//    (fail closed, so a missing secret can never hand out free paid plans or free paid bookings).
// "easebuzz" also needs the Easebuzz key and salt; without them payments are unavailable.
import { bindCorsRequest, corsHeaders, handleCors, type CorsOptions } from "./cors.ts";
import { easebuzzConfig } from "./easebuzz.ts";

export type PaymentMode = "mock" | "easebuzz" | "unavailable";

function rawMode(): string {
  return (Deno.env.get("PAYMENT_MODE") || "").trim().toLowerCase();
}

// True ONLY when PAYMENT_MODE=mock is set explicitly.
export function isExplicitMockMode(): boolean {
  return rawMode() === "mock";
}

// True when PAYMENT_MODE=easebuzz AND the Easebuzz key + salt are configured.
export function isEasebuzzMode(): boolean {
  return rawMode() === "easebuzz" && easebuzzConfig() !== null;
}

export function currentPaymentMode(): PaymentMode {
  if (isExplicitMockMode()) return "mock";
  if (isEasebuzzMode()) return "easebuzz";
  return "unavailable";
}

// Fail-closed answer used by every payment function when payments are off.
export function paymentsUnavailable(): Response {
  return json(503, { error: "Online payments are not available right now.", code: "PAYMENTS_UNAVAILABLE" });
}

// Never used for anything real — mock orders/payments only ever move fake
// money between mock records, so this does not need to be kept secret. It
// exists purely so the mock signature check in verify-payment and
// verify-plan-upgrade-payment is a genuine HMAC comparison (testable —
// "Simulate Signature Mismatch" actually exercises the rejection path)
// instead of an unconditional bypass.
export const MOCK_SIGNING_SECRET = "doctylia-mock-payment-secret-not-real";

export async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time string comparison for HMAC hex digests to prevent timing attacks.
export function timingSafeEqualHex(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a.trim().toLowerCase());
  const bBytes = enc.encode(b.trim().toLowerCase());
  if (aBytes.length === 0 || aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export function mockId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 14);
  return `${prefix}_mock_${rand}`;
}

export { corsHeaders };

const PAYMENT_CORS: CorsOptions = {
  allowHeaders: "authorization, x-client-info, apikey, content-type",
  allowMethods: "POST, OPTIONS",
};

export function beginPaymentRequest(req: Request): Response | null {
  bindCorsRequest(req, PAYMENT_CORS);
  return handleCors(req, PAYMENT_CORS);
}

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
