import { describe, expect, it, vi } from "vitest";
import { dropDirectoryHubs, dropPaths, proxySitemap, addMarketingUrls } from "./proxySitemap";

const XML = `<?xml version="1.0" encoding="UTF-8"?><urlset></urlset>`;
const req = (qs = "") => new Request(`https://doctylia.com/api/sitemap${qs}`);

describe("proxySitemap", () => {
  it("returns the XML with an application/xml content type", async () => {
    const f = vi.fn(async () => new Response(XML, { headers: { "Content-Type": "text/plain" } })) as unknown as typeof fetch;
    const res = await proxySitemap(req(), "https://x.supabase.co/", f);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    const body = await res.text();
    expect(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(body).toContain("<loc>https://doctylia.com/clinic-management-software</loc>"); // marketing pages are appended
    expect((f as any).mock.calls[0][0]).toBe("https://x.supabase.co/functions/v1/sitemap");
  });

  it("forwards the part parameter", async () => {
    const f = vi.fn(async () => new Response(XML)) as unknown as typeof fetch;
    await proxySitemap(req("?part=2"), "https://x.supabase.co", f);
    expect((f as any).mock.calls[0][0]).toBe("https://x.supabase.co/functions/v1/sitemap?part=2");
  });

  it("502s on upstream errors or non-XML bodies, and 503s without config", async () => {
    expect((await proxySitemap(req(), "https://x", (async () => new Response("boom", { status: 500 })) as typeof fetch)).status).toBe(502);
    expect((await proxySitemap(req(), "https://x", (async () => new Response("<html>")) as typeof fetch)).status).toBe(502);
    expect((await proxySitemap(req(), "https://x", (async () => { throw new Error("net"); }) as typeof fetch)).status).toBe(502);
    expect((await proxySitemap(req(), undefined)).status).toBe(503);
  });
});

describe("dropDirectoryHubs", () => {
  const xml = `<?xml version="1.0"?><urlset>
<url><loc>https://doctylia.com/doctors</loc></url>
<url><loc>https://doctylia.com/doctors/kota/ent</loc></url>
<url><loc>https://doctylia.com/dr/doctors</loc></url>
<url><loc>https://doctylia.com/health-articles</loc></url>
</urlset>`;

  it("removes /doctors and its hubs but keeps look-alikes and other pages", () => {
    const out = dropDirectoryHubs(xml);
    expect(out).not.toContain("https://doctylia.com/doctors<");
    expect(out).not.toContain("/doctors/kota/ent");
    expect(out).toContain("https://doctylia.com/dr/doctors");
    expect(out).toContain("https://doctylia.com/health-articles");
  });
});

describe("dropPaths", () => {
  const xml = `<?xml version="1.0"?><urlset>
<url><loc>https://doctylia.com/</loc></url>
<url><loc>https://doctylia.com/auth</loc><changefreq>monthly</changefreq></url>
<url><loc>https://doctylia.com/dr/auth</loc></url>
<url><loc>https://doctylia.com/about</loc></url>
</urlset>`;

  it("removes only the exact paths, keeping look-alikes", () => {
    const out = dropPaths(xml, ["/auth"]);
    expect(out).not.toContain("https://doctylia.com/auth<");
    expect(out).toContain("https://doctylia.com/dr/auth");
    expect(out).toContain("https://doctylia.com/about");
    expect(out).toContain("<urlset>");
  });

  it("is a no-op for an empty list, and proxySitemap applies it to the login page", async () => {
    expect(dropPaths(xml, [])).toBe(xml);
    const f = (async () => new Response(xml)) as typeof fetch;
    const res = await proxySitemap(req(), "https://x.supabase.co", f);
    const body = await res.text();
    expect(body).not.toContain("https://doctylia.com/auth<");
    expect(body).toContain("https://doctylia.com/about");
  });
});

describe("addMarketingUrls", () => {
  const set = `<?xml version="1.0"?><urlset>
<url><loc>https://doctylia.com/</loc></url>
</urlset>`;
  it("adds each marketing page once and is idempotent", () => {
    const once = addMarketingUrls(set);
    expect(once).toContain("<loc>https://doctylia.com/clinic-management-software</loc>");
    expect(once).toContain("<loc>https://doctylia.com/compare/eka-care</loc>");
    expect(once.match(/<loc>https:\/\/doctylia\.com\/solutions<\/loc>/g)).toHaveLength(1);
    expect(addMarketingUrls(once)).toBe(once);
  });
  it("leaves a sitemap index alone", () => {
    const idx = `<sitemapindex><sitemap><loc>https://doctylia.com/sitemap.xml?part=1</loc></sitemap></sitemapindex>`;
    expect(addMarketingUrls(idx)).toBe(idx);
  });
});

