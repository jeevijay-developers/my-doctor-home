import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { buildStaticPageHead } from "./src/lib/seo/staticPages";
import { wrapCrawlerBody } from "./src/lib/seo/injectHead";

// Vercel serves the built index.html for "/" before it applies rewrites, so the Edge function
// can never render the homepage. Bake the homepage's crawler content into index.html instead.
// (Other pages are rendered by api/seo.ts, which swaps this out - see ROOT_RE in injectHead.ts.)
const bakeHomepageContent = () => ({
  name: "bake-homepage-content",
  apply: "build" as const,
  transformIndexHtml: {
    order: "post" as const,
    handler(html: string) {
      const body = buildStaticPageHead("https://doctylia.com", "/")?.bodyHtml;
      if (!body || !html.includes('<div id="root"></div>')) return html;
      // The hero image is the mobile LCP element but React only requests it after the JS runs (~800ms late).
      // Preload it on the homepage only; renderPage() strips data-home-only tags from every other page's HTML.
      const preload = '<link rel="preload" as="image" href="/stitch/hero-dashboard-1200.webp" imagesrcset="/stitch/hero-dashboard-800.webp 800w, /stitch/hero-dashboard-1200.webp 1200w, /stitch/hero-dashboard.webp 2880w" imagesizes="(min-width: 1056px) 1024px, calc(100vw - 32px)" fetchpriority="high" data-home-only />';
      return html.replace('</head>', `    ${preload}
  </head>`).replace('<div id="root"></div>', `<div id="root">${wrapCrawlerBody(body)}</div>`);
    },
  },
});

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    watch: {
      ignored: ["**/docs/**", "**/dist/**", "**/*.md"],
    },
    hmr: {
      overlay: false,
    },
  },
  // mcpPlugin is disabled everywhere: on Windows its Supabase sync mishandles absolute
  // paths (see supabase/functions/mcp/index.ts), so that function is hand-maintained
  // and must never be regenerated, in dev or in a build.
  build: {
    cssMinify: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          // Exact package match: a loose "/react/" test also caught @tiptap/react and pulled the
          // whole rich-text editor into this (always-loaded) chunk.
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run\/router)\//.test(id)) {
            return "vendor-react";
          }
          if (id.includes("@supabase")) {
            return "vendor-supabase";
          }
          // @radix-ui is deliberately NOT forced into one chunk: that put every component (dialog, select,
          // popover...) on the critical path of pages that only use a tooltip. Rollup now splits it by use.
          // Do NOT force tiptap/prosemirror or jspdf/html2canvas into named vendor
          // chunks: doing so put Vite's shared preload helper inside them, so the
          // entry chunk statically imported ~1 MB of editor + PDF code on every
          // page, including the public doctor site. Left to Rollup they stay in
          // the lazy chunks that actually use them.
          // One chunk each instead of dozens of one-icon / one-function chunks: the doctor page
          // used to fetch ~80 JS files in a dependency chain before it could render.
          if (id.includes("node_modules/lucide-react/")) {
            return "vendor-icons";
          }
          if (id.includes("node_modules/date-fns/")) {
            return "vendor-date";
          }
          if (id.includes("framer-motion")) {
            return "vendor-motion";
          }
        },
      },
    },
  },
  plugins: [react(), bakeHomepageContent(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
