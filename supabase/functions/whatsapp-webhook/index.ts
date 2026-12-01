// Meta WhatsApp Cloud API webhook: delivery statuses for messages we sent.
//
// GET  - subscription check: echoes hub.challenge when hub.verify_token matches
//        the WHATSAPP_WEBHOOK_VERIFY_TOKEN secret.
// POST - status callbacks (sent / delivered / read / failed). Each one is matched to
//        notification_logs.provider_message_id ("wamid...") and updates that row.
//        The body must carry a valid X-Hub-Signature-256 made with the Meta app secret
//        (WHATSAPP_APP_SECRET); unsigned or wrongly signed posts are refused, so nobody
//        else can rewrite our delivery log.
//
// Incoming patient messages are ignored here (no PHI is stored from them).
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VERIFY_TOKEN = Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN") || "";
const APP_SECRET = Deno.env.get("WHATSAPP_APP_SECRET") || "";

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

type MetaStatus = {
  id?: string;
  status?: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    if (mode === "subscribe" && VERIFY_TOKEN && timingSafeEqual(token, VERIFY_TOKEN)) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!APP_SECRET) {
    console.error("whatsapp-webhook: WHATSAPP_APP_SECRET is not set; refusing unsigned callbacks");
    return new Response("Not configured", { status: 503 });
  }

  const raw = await req.text();
  const signature = req.headers.get("x-hub-signature-256") || "";
  const expected = `sha256=${await hmacSha256Hex(APP_SECRET, raw)}`;
  if (!timingSafeEqual(signature, expected)) return new Response("Invalid signature", { status: 401 });

  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const statuses: MetaStatus[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      for (const s of change?.value?.statuses ?? []) statuses.push(s);
    }
  }

  for (const s of statuses) {
    if (!s.id || !s.status) continue;
    const at = s.timestamp && /^\d+$/.test(s.timestamp) ? new Date(Number(s.timestamp) * 1000).toISOString() : new Date().toISOString();
    let update: Record<string, unknown> | null = null;
    if (s.status === "delivered") update = { delivered_at: at };
    else if (s.status === "read") update = { read_at: at };
    else if (s.status === "failed") {
      const e = s.errors?.[0];
      const msg = [e?.title || e?.message || "Delivery failed", e?.code ? `(code ${e.code})` : "", e?.error_data?.details ? `- ${e.error_data.details}` : ""]
        .filter(Boolean).join(" ").slice(0, 500);
      update = { status: "failed", error_message: msg };
    }
    if (!update) continue; // "sent" is already recorded when the API accepted the message

    const { error } = await admin.from("notification_logs").update(update).eq("provider_message_id", s.id);
    if (error) console.error("whatsapp-webhook: log update failed", { code: error.code, message: error.message });
    if (s.status === "read") {
      // A read receipt implies delivery even if the delivered callback was missed.
      await admin.from("notification_logs").update({ delivered_at: at }).eq("provider_message_id", s.id).is("delivered_at", null);
    }
  }

  return new Response("OK", { status: 200 });
});

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
