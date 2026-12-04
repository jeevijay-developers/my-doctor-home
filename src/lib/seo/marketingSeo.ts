// Crawler HTML + head for the marketing pages in marketingPages.ts.
//
// NOTE: relative imports only - Vercel's bundler does not resolve "@/".
import { escapeHtml, INDEXABLE, type PageHead } from "./injectHead";
import {
  COMPARISON_NOTE,
  MARKETING_GROUP_TITLES,
  MARKETING_UPDATED,
  MARKETING_UPDATED_LABEL,
  getMarketingPage,
  marketingPagesInGroup,
  type MarketingGroup,
  type MarketingPage,
} from "./marketingPages";

const e = escapeHtml;
const link = (p: MarketingPage) => `<li><a href="${p.path}">${e(p.label)}</a></li>`;

function hubBody(): string {
  const groups = (Object.keys(MARKETING_GROUP_TITLES) as Array<keyof typeof MARKETING_GROUP_TITLES>)
    .map((g) => `<h2>${e(MARKETING_GROUP_TITLES[g])}</h2><ul>${marketingPagesInGroup(g as MarketingGroup).map(link).join("")}</ul>`)
    .join("");
  return groups;
}

export function marketingBodyHtml(page: MarketingPage): string {
  const crumbs = `<nav aria-label="Breadcrumb"><a href="/">Doctylia</a>${page.group === "hub" ? "" : ' / <a href="/solutions">Solutions</a>'} / ${e(page.label)}</nav>`;
  const sections =
    page.group === "hub"
      ? hubBody()
      : page.sections
          .map(
            (s) =>
              `<h2>${e(s.h2)}</h2>` +
              (s.paragraphs ?? []).map((t) => `<p>${e(t)}</p>`).join("") +
              (s.bullets?.length ? `<ul>${s.bullets.map((b) => `<li>${e(b)}</li>`).join("")}</ul>` : ""),
          )
          .join("");
  const faq = page.faq?.length
    ? `<h2>Common questions</h2>${page.faq.map((f) => `<h3>${e(f.q)}</h3><p>${e(f.a)}</p>`).join("")}`
    : "";
  const related = page.related
    .map((path) => getMarketingPage(path))
    .filter((p): p is MarketingPage => !!p)
    .map(link);
  const relatedHtml = related.length ? `<h2>Related</h2><ul>${related.join("")}</ul>` : "";
  const others = page.related.filter((p) => !getMarketingPage(p));
  const otherLinks: Record<string, string> = {
    "/pricing": "Pricing",
    "/doctors": "Find a doctor",
    "/health-articles": "Health articles by doctors",
    "/features": "Features",
  };
  const extra = others.filter((p) => otherLinks[p]).map((p) => `<li><a href="${p}">${e(otherLinks[p])}</a></li>`).join("");
  const note = page.comparison ? `<p>${e(COMPARISON_NOTE)}</p>` : "";
  return (
    `<main>${crumbs}<h1>${e(page.h1)}</h1><p>${e(page.lead)}</p>${sections}${faq}${relatedHtml}${extra ? `<ul>${extra}</ul>` : ""}` +
    `<p><a href="/auth?mode=signup">Start a 7-day free trial</a> · <a href="/demo">Book a demo</a></p>${note}` +
    `<p>Last updated ${e(MARKETING_UPDATED_LABEL)}.</p></main>`
  );
}

export function marketingJsonLd(origin: string, page: MarketingPage) {
  const url = `${origin}${page.path}`;
  const crumbs = [{ name: "Doctylia", item: `${origin}/` }];
  if (page.group !== "hub") crumbs.push({ name: "Solutions", item: `${origin}/solutions` });
  crumbs.push({ name: page.label, item: url });
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: page.title,
        description: page.description,
        inLanguage: "en-IN",
        dateModified: MARKETING_UPDATED,
        isPartOf: { "@type": "WebSite", "@id": `${origin}/#website` },
      },
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "Doctylia",
        legalName: "Jeevijay Technologies Pvt. Ltd.",
        url: `${origin}/`,
        logo: `${origin}/doctylia-logo.png`,
      },
      ...(page.group === "head"
        ? [
            {
              "@type": "SoftwareApplication",
              "@id": `${origin}/#software`,
              name: "Doctylia",
              applicationCategory: "BusinessApplication",
              operatingSystem: "Web",
              inLanguage: "en-IN",
              description: page.lead,
              url,
              featureList: page.sections.find((s) => s.h2 === "What you get with Doctylia")?.bullets ?? page.sections[0]?.bullets ?? [],
              publisher: { "@id": `${origin}/#organization` },
            },
          ]
        : []),
      {
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.item })),
      },
    ],
  };
}

export function buildMarketingHead(origin: string, path: string): PageHead | null {
  const page = getMarketingPage(path);
  if (!page) return null;
  return {
    title: page.title,
    description: page.description,
    canonical: `${origin}${page.path}`,
    robots: INDEXABLE,
    jsonLd: [marketingJsonLd(origin, page)],
    bodyHtml: marketingBodyHtml(page),
  };
}
