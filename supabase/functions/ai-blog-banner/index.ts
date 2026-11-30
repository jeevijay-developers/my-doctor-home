import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { bindCorsRequest, corsHeaders, handleCors, type CorsOptions } from "../_shared/cors.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import { enforceAiDailyBudget } from "../_shared/aiBudget.ts";

const CORS: CorsOptions = { allowHeaders: "authorization, x-client-info, apikey, content-type" };

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const MAX_TITLE = 200;
const MAX_SHORT = 300;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const TIMEOUT_MS = 55_000;
// Tried in order; a model this key cannot use (404/400/403) just moves on to the next one.
const IMAGE_MODELS = ["gemini-3.1-flash-image", "gemini-2.5-flash-image"];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const oneLine = (v: unknown, max: number): string | null | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/[\x00-\x1f\x7f\u2028\u2029"`]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > max ? null : cleaned;
};

const buildPrompt = (title: string, category?: string, excerpt?: string) =>
  [
    `Create a wide landscape (16:9) banner illustration for a patient-education health article titled "${title}".`,
    category ? `Topic area: ${category}.` : "",
    excerpt ? `Summary: ${excerpt}` : "",
    "Style: clean, modern, calm editorial illustration with soft, reassuring colours and plenty of empty space.",
    "Strict rules: no text, no letters, no numbers, no captions, no logos, no watermarks; no photographs of real people or identifiable faces; no blood, wounds, surgery or other graphic medical imagery.",
  ].filter(Boolean).join(" ");

const fromBase64 = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

serve(async (req) => {
  bindCorsRequest(req, CORS);
  const preflight = handleCors(req, CORS);
  if (preflight) return preflight;

  try {
    const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: userData } = await admin.auth.getUser(jwt);
    const doctorId = userData?.user?.id;
    if (!doctorId) return json({ error: "Not authenticated" }, 401);

    const { data: allowed } = await admin.rpc("doctor_has_feature", { _doctor_id: doctorId, _feature_key: "ai_blog_writer" });
    if (!allowed) return json({ error: "AI banner images are not available on this plan" }, 403);

    let parsed: any;
    try { parsed = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
    const title = oneLine(parsed?.title, MAX_TITLE);
    const category = oneLine(parsed?.category, 60);
    const excerpt = oneLine(parsed?.excerpt, MAX_SHORT);
    if (!title) return json({ error: "title is required" }, 400);
    if (category === null || excerpt === null) return json({ error: "category or excerpt is invalid or too long" }, 400);

    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
    if (!GEMINI_API_KEY) {
      console.error("ai-blog-banner: GEMINI_API_KEY is not configured");
      return json({ error: "Banner generation is not available right now.", code: "IMAGE_UNAVAILABLE" }, 502);
    }

    // Images cost more than text: 15 per hour for this signed-in doctor.
    const limited = await enforceRateLimit(admin, { key: `ai-blog-banner:doctor:${doctorId}`, limit: 15, windowSeconds: 60 * 60 });
    if (limited) return limited;
    const overBudget = await enforceAiDailyBudget(admin, doctorId, "banner");
    if (overBudget) return overBudget;

    const prompt = buildPrompt(title, category, excerpt);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let image: { mime: string; data: string } | null = null;
    const attempts: string[] = [];
    try {
      for (const model of IMAGE_MODELS) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } }),
        });
        if (!res.ok) {
          attempts.push(`${model}:${res.status}`);
          if (res.status === 429) return json({ error: "The image service is busy. Please try again in a minute.", code: "BUSY" }, 429);
          continue;
        }
        const body = await res.json().catch(() => null);
        const parts: any[] = body?.candidates?.[0]?.content?.parts ?? [];
        const hit = parts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
        const inline = hit?.inlineData ?? hit?.inline_data;
        if (inline?.data) {
          image = { mime: String(inline.mimeType ?? inline.mime_type ?? "image/png"), data: inline.data };
          break;
        }
        attempts.push(`${model}:no-image`);
      }
    } finally {
      clearTimeout(timeoutId);
    }

    if (!image) {
      console.error("ai-blog-banner: no image from any model", attempts);
      return json({ error: "Banner generation is not available right now. You can upload a cover image instead.", code: "IMAGE_UNAVAILABLE" }, 502);
    }

    const bytes = fromBase64(image.data);
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
      return json({ error: "The generated image could not be used. Please try again.", code: "IMAGE_UNAVAILABLE" }, 502);
    }
    const ext = image.mime.includes("jpeg") ? "jpg" : image.mime.includes("webp") ? "webp" : "png";
    const path = `${doctorId}/blog/ai-banner-${Date.now()}.${ext}`;
    const { error: uploadError } = await admin.storage.from("doctor-uploads").upload(path, bytes, { contentType: image.mime, upsert: false });
    if (uploadError) {
      console.error("ai-blog-banner: upload failed", uploadError.message);
      return json({ error: "Could not save the banner. Please try again." }, 500);
    }
    const { data: pub } = admin.storage.from("doctor-uploads").getPublicUrl(path);
    return json({ url: pub.publicUrl });
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === "AbortError";
    console.error("ai-blog-banner error:", e);
    return json(
      timedOut
        ? { error: "Banner generation took too long. Please try again.", code: "IMAGE_UNAVAILABLE" }
        : { error: "Something went wrong. Please try again." },
      timedOut ? 504 : 500,
    );
  }
});
