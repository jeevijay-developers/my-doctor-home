// Pure planning for the IndexNow worker (no Deno APIs, so Vitest can test it).
// The public sitemap is the single source of truth for "which pages are real, public and indexable":
// it already leaves out cancelled clinics, thin or hidden posts and the hidden directory. Pinging exactly
// what it lists means no eligibility rule is duplicated here.

export type SitemapEntry = { url: string; lastmod: string | null };
export type PingState = { url: string; last_lastmod: string | null; pinged_at: string };

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** URLs (and lastmod when present) of a sitemap, for one host only. */
export function parseSitemap(xml: string, host: string): SitemapEntry[] {
  const out = new Map<string, SitemapEntry>();
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(m[1])?.[1];
    if (!loc) continue;
    const url = decode(loc.trim());
    try {
      if (new URL(url).host !== host) continue;
    } catch {
      continue;
    }
    const lastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1]?.trim() ?? null;
    out.set(url, { url, lastmod });
  }
  return [...out.values()];
}

export type PingPlan = {
  /** New pages, or pages whose lastmod moved (and were not pinged recently). */
  send: SitemapEntry[];
  /** Pages we pinged before that the sitemap no longer lists (unpublished, hidden, removed). */
  gone: string[];
};

export function planPings(
  entries: SitemapEntry[],
  state: PingState[],
  now: Date,
  opts: { minRepingMs: number; max: number },
): PingPlan {
  const known = new Map(state.map((s) => [s.url, s]));
  const listed = new Set(entries.map((e) => e.url));
  const fresh: SitemapEntry[] = [];
  const changed: SitemapEntry[] = [];
  for (const e of entries) {
    const s = known.get(e.url);
    if (!s) {
      fresh.push(e);
    } else if (e.lastmod && e.lastmod !== s.last_lastmod && now.getTime() - new Date(s.pinged_at).getTime() >= opts.minRepingMs) {
      changed.push(e);
    }
  }
  const send = [...fresh, ...changed].slice(0, opts.max);
  const gone = state.filter((s) => !listed.has(s.url)).map((s) => s.url).slice(0, opts.max);
  return { send, gone };
}
