// Public, read-only: lets the Doctor/Super Admin testing dashboards show a
// MOCK/LIVE badge proactively, mirroring get-payment-mode/index.ts exactly.
// `mode` is the WhatsApp mode (the channel patients actually receive messages
// on); `whatsapp` and `sms` report each channel separately.
import {
  resolveNotificationMode, beginNotificationRequest, corsHeaders, json, hasWhatsAppCredentials, hasSmsCredentials,
} from "../_shared/notificationProviders.ts";

Deno.serve((req) => {
  const preflight = beginNotificationRequest(req);
  if (preflight) return preflight;
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "Method not allowed" });

  // WhatsApp is the patient channel that actually sends, so it decides the badge.
  const whatsapp = resolveNotificationMode(hasWhatsAppCredentials);
  const sms = resolveNotificationMode(hasSmsCredentials);
  return new Response(JSON.stringify({ mode: whatsapp, whatsapp, sms }), {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=60, s-maxage=300",
    },
  });
});
