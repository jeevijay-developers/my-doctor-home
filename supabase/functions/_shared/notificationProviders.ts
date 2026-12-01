// Mock/live provider abstraction for WhatsApp + SMS delivery, following
// the same mock/live convention this codebase uses elsewhere.
//
// NOTIFICATION_MODE=mock  -> always mock, even if provider keys are present.
// NOTIFICATION_MODE=live  -> always live (still fails per-channel if that
//                            channel's real keys aren't configured).
// unset                    -> auto: mock if a channel's real key(s) aren't
//                             configured, live if they are. This is what
//                             makes "no keys yet" work with zero config.
import { bindCorsRequest, corsHeaders, handleCors, type CorsOptions } from "./cors.ts";

export type NotificationMode = "mock" | "live";

export function resolveNotificationMode(hasLiveCredentials: boolean): NotificationMode {
  const raw = (Deno.env.get("NOTIFICATION_MODE") || "").trim().toLowerCase();
  if (raw === "mock" || raw === "live") return raw;
  return hasLiveCredentials ? "live" : "mock";
}

export type SendResult = {
  status: "sent" | "simulated" | "failed";
  provider: string;
  provider_message_id: string | null;
  error_message: string | null;
  /** Failed for a reason worth trying again later (network, Meta 5xx or throttling). */
  retryable?: boolean;
};

const WHATSAPP_ACCESS_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
const WHATSAPP_API_VERSION = (Deno.env.get("WHATSAPP_API_VERSION") || "v22.0").trim();
const SMS_API_KEY = Deno.env.get("SMS_API_KEY");
const SMS_API_URL = Deno.env.get("SMS_API_URL");

/** True when the Meta Cloud API credentials are present (used by get-notification-mode too). */
export const hasWhatsAppCredentials = Boolean(WHATSAPP_ACCESS_TOKEN && WHATSAPP_PHONE_NUMBER_ID);
export const hasSmsCredentials = Boolean(SMS_API_KEY && SMS_API_URL);

function mockMessageId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 14);
  return `${prefix}_mock_${rand}`;
}

// Meta error codes that mean "try again later" rather than "this message is wrong".
const RETRYABLE_META_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);

export type WhatsAppTemplateSend = {
  /** Digits only, country code first, no "+" (e.g. "919876543210"). */
  to: string;
  templateName: string;
  /** Name approved in WhatsApp Manager when it differs from templateName. */
  metaTemplateName?: string;
  languageCode: string;
  bodyParams: string[];
  /** Suffix for the template's dynamic URL button (index 0), or null when it has none. */
  buttonUrlParam: string | null;
};

const WHATSAPP_WABA_ID = Deno.env.get("WHATSAPP_WABA_ID");

export type MetaTemplate = {
  name: string; language: string; status: string; category?: string;
  /** Body text with {{n}} placeholders and the button URLs, for diagnostics. */
  body?: string; buttons?: string[];
};

let catalogCache: { at: number; templates: MetaTemplate[] } | null = null;

/** The message templates in WhatsApp Manager (name, language code, status). Cached for 10 minutes. */
export async function listWhatsAppTemplates(force = false): Promise<MetaTemplate[]> {
  if (!force && catalogCache && Date.now() - catalogCache.at < 10 * 60_000) return catalogCache.templates;
  if (!WHATSAPP_ACCESS_TOKEN || !WHATSAPP_WABA_ID) throw new Error("WHATSAPP_ACCESS_TOKEN / WHATSAPP_WABA_ID not configured");
  const templates: MetaTemplate[] = [];
  let url: string | null =
    `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_WABA_ID}/message_templates?fields=name,language,status,category,components&limit=200`;
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await fetch(url, { headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}` }, signal: AbortSignal.timeout(15_000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Template list returned ${res.status}`);
    for (const t of data?.data ?? []) {
      // deno-lint-ignore no-explicit-any
      const comps: any[] = Array.isArray(t.components) ? t.components : [];
      const body = comps.find((c) => c?.type === "BODY")?.text;
      const buttons = comps.filter((c) => c?.type === "BUTTONS")
        .flatMap((c) => (c.buttons ?? []).map((b: { text?: string; url?: string }) => `${b.text ?? ""} -> ${b.url ?? ""}`));
      templates.push({ name: t.name, language: t.language, status: t.status, category: t.category, body, buttons });
    }
    url = data?.paging?.next ?? null;
  }
  catalogCache = { at: Date.now(), templates };
  return templates;
}

/**
 * The language code to send a template in: the requested one if that version is approved,
 * otherwise the approved English version (Meta's "English" can be en, en_US or en_GB), otherwise
 * any approved version. Returns an explanation when no approved version exists.
 */
async function resolveTemplateLanguage(name: string, wanted: string): Promise<{ language: string } | { error: string }> {
  let list: MetaTemplate[];
  try {
    list = (await listWhatsAppTemplates()).filter((t) => t.name === name);
  } catch {
    return { language: wanted }; // cannot check: send as asked and let Meta answer
  }
  if (list.length === 0) return { error: `Template "${name}" does not exist in WhatsApp Manager` };
  const approved = list.filter((t) => t.status === "APPROVED");
  const pick = approved.find((t) => t.language === wanted)
    ?? approved.find((t) => t.language.toLowerCase().startsWith("en"))
    ?? approved[0];
  if (pick) return { language: pick.language };
  return { error: `Template "${name}" is ${list.map((t) => `${t.status} (${t.language})`).join(", ")} in WhatsApp Manager, not APPROVED` };
}

// WhatsApp send through the Meta WhatsApp Cloud API, using an approved template.
// Outside a 24-hour customer-service window, templates are the only messages Meta delivers.
export async function sendWhatsAppTemplate(msg: WhatsAppTemplateSend): Promise<SendResult> {
  const mode = resolveNotificationMode(hasWhatsAppCredentials);
  if (mode === "mock") {
    return { status: "simulated", provider: "mock", provider_message_id: mockMessageId("wa"), error_message: null };
  }
  if (!WHATSAPP_ACCESS_TOKEN || !WHATSAPP_PHONE_NUMBER_ID) {
    return { status: "failed", provider: "whatsapp", provider_message_id: null, error_message: "WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID not configured" };
  }

  const metaName = msg.metaTemplateName || msg.templateName;
  const lang = await resolveTemplateLanguage(metaName, msg.languageCode);
  if ("error" in lang) {
    return { status: "failed", provider: "whatsapp", provider_message_id: null, error_message: lang.error, retryable: false };
  }

  const components: unknown[] = [];
  if (msg.bodyParams.length > 0) {
    components.push({ type: "body", parameters: msg.bodyParams.map((text) => ({ type: "text", text })) });
  }
  if (msg.buttonUrlParam) {
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: msg.buttonUrlParam }] });
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}` },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: msg.to,
          type: "template",
          template: { name: metaName, language: { code: lang.language }, components },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = Number(data?.error?.code);
      const detail = data?.error?.error_data?.details;
      const message = [data?.error?.message || `WhatsApp API returned ${res.status}`, Number.isFinite(code) ? `(code ${code})` : "", detail ? `- ${detail}` : ""]
        .filter(Boolean).join(" ").slice(0, 500);
      return {
        status: "failed", provider: "whatsapp", provider_message_id: null, error_message: message,
        retryable: res.status >= 500 || res.status === 429 || RETRYABLE_META_CODES.has(code),
      };
    }
    return { status: "sent", provider: "whatsapp", provider_message_id: data?.messages?.[0]?.id ?? null, error_message: null };
  } catch (e) {
    return { status: "failed", provider: "whatsapp", provider_message_id: null, error_message: e instanceof Error ? e.message : "WhatsApp send failed", retryable: true };
  }
}

// SMS send — same generic-POST placeholder shape as sendWhatsApp above,
// swap the request/response mapping for whichever SMS provider is chosen.
export async function sendSms(to: string, message: string): Promise<SendResult> {
  const mode = resolveNotificationMode(hasSmsCredentials);
  if (mode === "mock") {
    return { status: "simulated", provider: "mock", provider_message_id: mockMessageId("sms"), error_message: null };
  }
  if (!SMS_API_KEY || !SMS_API_URL) {
    return { status: "failed", provider: "sms", provider_message_id: null, error_message: "SMS_API_KEY / SMS_API_URL not configured" };
  }
  try {
    const res = await fetch(SMS_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SMS_API_KEY}` },
      body: JSON.stringify({ to, message }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { status: "failed", provider: "sms", provider_message_id: null, error_message: data?.error?.message || `SMS API returned ${res.status}` };
    }
    return { status: "sent", provider: "sms", provider_message_id: data?.id || data?.message_id || null, error_message: null };
  } catch (e) {
    return { status: "failed", provider: "sms", provider_message_id: null, error_message: e instanceof Error ? e.message : "SMS send failed" };
  }
}

export { corsHeaders };

const NOTIFICATION_CORS: CorsOptions = {
  allowHeaders: "authorization, x-client-info, apikey, content-type",
};

export function beginNotificationRequest(req: Request): Response | null {
  bindCorsRequest(req, NOTIFICATION_CORS);
  return handleCors(req, NOTIFICATION_CORS);
}

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
