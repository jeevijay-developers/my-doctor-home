import { describe, expect, it } from "vitest";
import { MARKETING_PAGES, MARKETING_PATHS, getMarketingPage, marketingPagesInGroup } from "./marketingPages";
import { buildMarketingHead, marketingBodyHtml } from "./marketingSeo";

const ALLOWED_EXTERNAL = new Set(["/pricing", "/doctors", "/health-articles", "/features"]);
const BANNED = /#1|\bno\.? ?1\b|number one|\bbest\b|\bleading\b|most trusted|fastest|guarantee|cheapest|\bworld[- ]class\b/i;
const allText = (p: (typeof MARKETING_PAGES)[number]) =>
  [p.title, p.description, p.h1, p.lead, p.label, ...(p.faq ?? []).flatMap((f) => [f.q, f.a]), ...p.sections.flatMap((s) => [s.h2, ...(s.paragraphs ?? []), ...(s.bullets ?? [])])].join(" \n ");

describe("marketing pages", () => {
  it("has every group", () => {
    for (const g of ["head", "solution", "specialty", "city", "compare", "hub"] as const) {
      expect(marketingPagesInGroup(g).length).toBeGreaterThan(0);
    }
    expect(marketingPagesInGroup("specialty")).toHaveLength(19);
    expect(marketingPagesInGroup("compare").map((p) => p.path)).toEqual([
      "/compare/practo-ray", "/compare/docpulse", "/compare/healthplix", "/compare/healthray", "/compare/eka-care",
    ]);
    for (const slug of ["kota", "jaipur", "indore", "bhopal", "rewa", "jabalpur"]) {
      expect(getMarketingPage(`/doctor-website-in/${slug}`)).not.toBeNull();
    }
  });

  it("has unique paths, titles and descriptions", () => {
    for (const key of ["path", "title", "description", "h1"] as const) {
      const vals = MARKETING_PAGES.map((p) => p[key]);
      expect(new Set(vals).size, key).toBe(vals.length);
    }
  });

  it("fits search-result snippets", () => {
    for (const p of MARKETING_PAGES) {
      expect(p.title.length, p.path + " title").toBeLessThanOrEqual(60);
      expect(p.description.length, p.path + " description").toBeLessThanOrEqual(160);
      expect(p.description.length, p.path + " description min").toBeGreaterThanOrEqual(70);
    }
  });

  it("makes no unprovable claims and states no prices", () => {
    for (const p of MARKETING_PAGES) {
      expect(allText(p), p.path).not.toMatch(BANNED);
      expect(allText(p), p.path + " price").not.toMatch(/₹|\brs\.? ?\d|\binr\b/i);
    }
  });

  it("links only to pages that exist", () => {
    for (const p of MARKETING_PAGES) {
      for (const r of p.related) {
        expect(getMarketingPage(r) !== null || ALLOWED_EXTERNAL.has(r), `${p.path} -> ${r}`).toBe(true);
      }
    }
  });

  it("states nothing negative about competitors", () => {
    for (const p of marketingPagesInGroup("compare")) {
      expect(allText(p), p.path).not.toMatch(/\b(worse|lacks?|cannot|can't|poor|expensive|overpriced|inferior|slow|unreliable)\b/i);
      expect(p.comparison).toBe(true);
    }
  });

  it("renders crawler HTML with one h1, headings, links and a trial CTA", () => {
    for (const p of MARKETING_PAGES) {
      const html = marketingBodyHtml(p);
      expect(html.match(/<h1>/g), p.path).toHaveLength(1);
      expect(html).toContain('href="/auth?mode=signup"');
      if (p.group !== "hub") expect(html).toContain("<h2>");
    }
    const hub = marketingBodyHtml(getMarketingPage("/solutions")!);
    for (const path of MARKETING_PATHS) if (path !== "/solutions") expect(hub).toContain(`href="${path}"`);
  });

  it("renders visible Q&A (no FAQPage markup) and accurate SoftwareApplication data on the head pages", () => {
    const page = getMarketingPage("/clinic-management-software")!;
    expect(page.faq!.length).toBeGreaterThanOrEqual(4);
    const html = marketingBodyHtml(page);
    expect(html).toContain("<h2>Common questions</h2>");
    expect(html.match(/<h3>/g)).toHaveLength(page.faq!.length);
    const graph = (buildMarketingHead("https://doctylia.com", page.path)!.jsonLd![0] as any)["@graph"];
    const types = graph.map((x: any) => x["@type"]);
    expect(types).toEqual(["WebPage", "Organization", "SoftwareApplication", "BreadcrumbList"]);
    expect(JSON.stringify(graph)).not.toMatch(/FAQPage|aggregateRating|review|ratingValue|offers|price/i);
    expect(graph[2].featureList.length).toBeGreaterThan(3);
    // other groups get the organization but not a software entity
    const city = (buildMarketingHead("https://doctylia.com", "/doctor-website-in/kota")!.jsonLd![0] as any)["@graph"].map((x: any) => x["@type"]);
    expect(city).toEqual(["WebPage", "Organization", "BreadcrumbList"]);
  });

  it("escapes content and builds head + JSON-LD", () => {
    const head = buildMarketingHead("https://doctylia.com", "/clinic-software-for/dentists")!;
    expect(head.canonical).toBe("https://doctylia.com/clinic-software-for/dentists");
    expect(head.robots).toContain("index, follow");
    expect((head.jsonLd![0] as any)["@graph"].map((x: any) => x["@type"])).toEqual(["WebPage", "Organization", "BreadcrumbList"]);
    expect(buildMarketingHead("https://doctylia.com", "/nope")).toBeNull();
    expect(marketingBodyHtml(getMarketingPage("/compare/practo-ray")!)).toContain("trademarks");
  });
});
