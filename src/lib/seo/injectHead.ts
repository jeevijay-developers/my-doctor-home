// Rewrites the built index.html so crawlers (which mostly don't run JS) receive
// page-specific head tags and readable content. React's createRoot() replaces
// whatever is inside #root, so the injected body never causes a hydration clash.

export function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON for a <script type="application/ld+json">; "<" is escaped so it cannot close the tag. */
export function jsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(new RegExp(String.fromCharCode(0x2028), "g"), "\\u2028")
    .replace(new RegExp(String.fromCharCode(0x2029), "g"), "\\u2029");
}

export interface PageHead {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  ogType?: string;
  image?: string;
  jsonLd?: unknown[];
  /** Trusted HTML (callers must escape their own interpolations). */
  bodyHtml?: string;
  /** Origins to open a connection to early (e.g. the Supabase API/storage host). */
  preconnect?: string[];
  /** LCP image to fetch immediately, before any JavaScript runs. Must equal the <img src>. */
  preloadImage?: string;
  /** Same-origin .woff2 files that style above-the-fold text, fetched before the CSS that names them is parsed. */
  preloadFonts?: string[];
  /** Public data for the page's own JavaScript, as a JSON script tag with this id (never executed). */
  embed?: { id: string; data: unknown };
}

export const INDEXABLE = "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1";
export const NOINDEX = "noindex, follow";

// Visually hidden (not display:none, which crawlers may discount) so people don't see the raw
// crawler text flash before React mounts and replaces #root's contents. The wrapper carries
// data-ssr so renderPage can swap out a body that was already baked into the built index.html
// (the homepage, see vite.config.ts); bodies must not contain nested <div>s.
const HIDDEN_STYLE =
  "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";
const ROOT_RE = /<div id="root">(?:<div data-ssr[^>]*>[\s\S]*?<\/div>)?<\/div>/;

export function wrapCrawlerBody(bodyHtml: string): string {
  return `<div data-ssr style="${HIDDEN_STYLE}">${bodyHtml}</div>`;
}

export function renderPage(template: string, page: PageHead): string {
  let html = template
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, "")
    // Tags the homepage build adds for itself (e.g. the hero image preload) must not leak onto other pages.
    .replace(/<link\b[^>]*\bdata-home-only\b[^>]*>\s*/gi, "")
    .replace(/<meta\s+(?:name|property)="(?:description|robots|og:[^"]*|twitter:[^"]*)"[^>]*>\s*/gi, "")
    .replace(/<script\s+type="application\/ld\+json">[\s\S]*?<\/script>\s*/gi, "")
    .replace(/<script\s+id="[^"]*"\s+type="application\/json">[\s\S]*?<\/script>\s*/gi, "");

  const t = escapeHtml(page.title);
  const d = escapeHtml(page.description);
  const c = escapeHtml(page.canonical);
  const tags = [
    // Resource hints first so the browser can act on them before parsing the rest.
    ...(page.preconnect ?? []).map((origin) => `<link rel="preconnect" href="${escapeHtml(origin)}" crossorigin />`),
    ...(page.preloadImage
      ? [`<link rel="preload" as="image" href="${escapeHtml(page.preloadImage)}" fetchpriority="high" />`]
      : []),
    // Font preloads need `crossorigin` even when same-origin, or the browser fetches the file twice.
    ...(page.preloadFonts ?? []).map(
      (href) => `<link rel="preload" as="font" type="font/woff2" href="${escapeHtml(href)}" crossorigin />`,
    ),
    `<title>${t}</title>`,
    `<meta name="description" content="${d}" />`,
    `<meta name="robots" content="${escapeHtml(page.robots)}" />`,
    `<link rel="canonical" href="${c}" />`,
    `<meta property="og:type" content="${escapeHtml(page.ogType ?? "website")}" />`,
    `<meta property="og:site_name" content="Doctylia" />`,
    `<meta property="og:locale" content="en_IN" />`,
    `<meta property="og:url" content="${c}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta name="twitter:card" content="${page.image ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    ...(page.image
      ? [
          `<meta property="og:image" content="${escapeHtml(page.image)}" />`,
          `<meta name="twitter:image" content="${escapeHtml(page.image)}" />`,
        ]
      : []),
    ...(page.jsonLd ?? []).map((j) => `<script type="application/ld+json">${jsonForScript(j)}</script>`),
    ...(page.embed
      ? [`<script id="${escapeHtml(page.embed.id)}" type="application/json">${jsonForScript(page.embed.data)}</script>`]
      : []),
  ].join("\n    ");

  html = html.replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
  if (page.bodyHtml) {
    html = html.replace(ROOT_RE, () => `<div id="root">${wrapCrawlerBody(page.bodyHtml!)}</div>`);
  }
  return html;
}
