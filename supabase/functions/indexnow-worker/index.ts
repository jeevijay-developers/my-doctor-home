// IndexNow worker: runs every 30 minutes from pg_cron (migration 20261206110000_indexnow_worker.sql).
//
// Reads the public sitemap (the one list of real, indexable pages), compares it with what was already
// sent (table indexnow_state) and tells IndexNow (Bing, Yandex, Seznam, Naver ...) about
//   - pages that are new or whose lastmod moved (at most once every 6 hours per page), and
//   - pages that left the sitemap (unpublished, hidden, cancelled), so engines drop them.
// Google does not use IndexNow; for Google the sitemap itself is the automatic signal.
//
// Auth: x-worker-secret (Vault secret `indexnow_worker_secret`, checked through
// verify_indexnow_worker_secret) or the service role key. Best effort: a failure here affects nothing else.
import { createClient } from "npm:@supabase/supabase-js@2";
import { parseSitemap, planPings, type PingState } from "../_shared/indexnowPlan.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const HOST = "doctylia.com";
// Not a secret: IndexNow requires the key to be publicly readable at /<key>.txt (public/<key>.txt).
const KEY = Deno.env.get("INDEXNOW_KEY") || "d41347dc5c5d4194a901ed775c9e6493";
const MIN_REPING_MS = 6 * 3600_000;
const MAX_PER_RUN = 2000;
const CHUNK = 500;
// A sitemap this small means the fetch went wrong; never read it as "everything was removed".
const MIN_SITEMAP_URLS = 20;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function isSystemCaller(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ") && auth.slice(7) === SERVICE_KEY) return true;
  const secret = req.headers.get("x-worker-secret") || "";
  if (secret.length < 32) return false;
  const { data, error } = await admin.rpc("verify_indexnow_worker_secret", { _secret: secret });
  if (error) console.error("indexnow: secret check failed", { code: error.code, message: error.message });
  return data === true;
}

async function submit(urls: string[]): Promise<boolean> {
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: urls }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 200 || res.status === 202) return true;
  console.error("indexnow: rejected", res.status, (await res.text()).slice(0, 200));
  return false;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!(await isSystemCaller(req))) return json(401, { error: "Unauthorized" });

  // A throwaway query string skips the CDN copy, so a page published minutes ago is seen at once.
  const sm = await fetch(`https://${HOST}/sitemap.xml?indexnow=${Date.now()}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!sm?.ok) return json(200, { ok: false, reason: "sitemap unavailable" });
  const entries = parseSitemap(await sm.text(), HOST);
  if (entries.length < MIN_SITEMAP_URLS) return json(200, { ok: false, reason: "sitemap too small", count: entries.length });

  const { data: rows, error } = await admin.from("indexnow_state").select("url,last_lastmod,pinged_at").limit(20000);
  if (error) return json(200, { ok: false, reason: "state unreadable" });

  const plan = planPings(entries, (rows ?? []) as PingState[], new Date(), { minRepingMs: MIN_REPING_MS, max: MAX_PER_RUN });
  const lastmodOf = new Map(entries.map((e) => [e.url, e.lastmod]));
  let sent = 0;
  let removed = 0;

  for (let i = 0; i < plan.send.length; i += CHUNK) {
    const chunk = plan.send.slice(i, i + CHUNK).map((e) => e.url);
    if (!(await submit(chunk).catch(() => false))) break;
    const now = new Date().toISOString();
    await admin.from("indexnow_state").upsert(chunk.map((url) => ({ url, last_lastmod: lastmodOf.get(url) ?? null, pinged_at: now })));
    sent += chunk.length;
  }
  for (let i = 0; i < plan.gone.length; i += CHUNK) {
    const chunk = plan.gone.slice(i, i + CHUNK);
    if (!(await submit(chunk).catch(() => false))) break;
    await admin.from("indexnow_state").delete().in("url", chunk);
    removed += chunk.length;
  }
  return json(200, { ok: true, listed: entries.length, sent, removed });
});
