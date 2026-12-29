// Easebuzz webhook forwarder (pattern taken from Hostylia, where it runs in production).
//
// Easebuzz only calls URLs on the merchant's registered domain, so the Easebuzz dashboard points at
// https://www.doctylia.com/api/easebuzz/webhook and this route passes the request, byte for byte, to the
// `easebuzz-callback` Edge Function, which checks the signature, confirms the payment with Easebuzz and
// settles it. Nothing is parsed, trusted or stored here; the function's status code goes back to Easebuzz
// unchanged, so a 5xx there still makes Easebuzz retry.
export const config = { runtime: "edge", regions: ["syd1"] };

const FORWARD_TIMEOUT_MS = 25_000;

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const base = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").trim();
  if (!base) return new Response("Webhook not configured", { status: 503 });
  const body = await req.text();
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/functions/v1/easebuzz-callback`, {
      method: "POST",
      headers: { "Content-Type": req.headers.get("content-type") ?? "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch {
    // Easebuzz retries a failed delivery; settlement is idempotent on the other side.
    return new Response("error", { status: 502 });
  }
}
