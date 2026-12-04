import { describe, expect, it } from "vitest";
import { parseSitemap, planPings } from "../../../supabase/functions/_shared/indexnowPlan";

const xml = `<urlset>
<url><loc>https://doctylia.com/</loc></url>
<url><loc>https://doctylia.com/dr/a?x=1&amp;y=2</loc><lastmod>2026-12-01</lastmod></url>
<url><loc>https://other.com/x</loc></url>
<url><loc>https://doctylia.com/dr/a?x=1&amp;y=2</loc><lastmod>2026-12-02</lastmod></url>
<url><loc>not a url</loc></url>
</urlset>`;

const HOUR = 3600_000;
const now = new Date("2026-12-10T12:00:00Z");
const opts = { minRepingMs: 6 * HOUR, max: 100 };
const ago = (h: number) => new Date(now.getTime() - h * HOUR).toISOString();

describe("parseSitemap", () => {
  it("keeps this host only, decodes entities, drops duplicates and junk", () => {
    const e = parseSitemap(xml, "doctylia.com");
    expect(e.map((x) => x.url)).toEqual(["https://doctylia.com/", "https://doctylia.com/dr/a?x=1&y=2"]);
    expect(e[1].lastmod).toBe("2026-12-02");
    expect(e[0].lastmod).toBeNull();
  });
});

describe("planPings", () => {
  const entries = [
    { url: "https://doctylia.com/", lastmod: null },
    { url: "https://doctylia.com/dr/a", lastmod: "2026-12-10" },
    { url: "https://doctylia.com/dr/b", lastmod: "2026-12-10" },
  ];

  it("sends pages never sent", () => {
    expect(planPings(entries, [], now, opts).send).toHaveLength(3);
  });

  it("skips unchanged pages and pages without a lastmod that were sent", () => {
    const state = [
      { url: "https://doctylia.com/", last_lastmod: null, pinged_at: ago(100) },
      { url: "https://doctylia.com/dr/a", last_lastmod: "2026-12-10", pinged_at: ago(100) },
      { url: "https://doctylia.com/dr/b", last_lastmod: "2026-12-10", pinged_at: ago(100) },
    ];
    expect(planPings(entries, state, now, opts)).toEqual({ send: [], gone: [] });
  });

  it("re-sends a changed page, but not within the quiet period", () => {
    const old = (h: number) => [{ url: "https://doctylia.com/dr/a", last_lastmod: "2026-12-01", pinged_at: ago(h) }];
    expect(planPings([entries[1]], old(7), now, opts).send).toHaveLength(1);
    expect(planPings([entries[1]], old(2), now, opts).send).toHaveLength(0);
  });

  it("reports pages that left the sitemap", () => {
    const state = [{ url: "https://doctylia.com/dr/gone", last_lastmod: null, pinged_at: ago(1) }];
    expect(planPings(entries, state, now, opts).gone).toEqual(["https://doctylia.com/dr/gone"]);
  });

  it("caps one run, new pages first", () => {
    const state = [{ url: "https://doctylia.com/dr/a", last_lastmod: "2026-12-01", pinged_at: ago(50) }];
    const plan = planPings(entries, state, now, { ...opts, max: 2 });
    expect(plan.send.map((e) => e.url)).toEqual(["https://doctylia.com/", "https://doctylia.com/dr/b"]);
  });
});
