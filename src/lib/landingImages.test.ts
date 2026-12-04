import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

function webpSize(path: string): { w: number; h: number } {
  const b = readFileSync(path);
  expect(b.toString("ascii", 0, 4) + b.toString("ascii", 8, 12), path).toBe("RIFFWEBP");
  const t = b.toString("ascii", 12, 16);
  if (t === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (t === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  const v = b.readUInt32LE(21);
  return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 };
}

describe("homepage hero image", () => {
  const hero = read("src/components/landing/LandingHero.tsx");
  const vite = read("vite.config.ts");
  const srcset = /srcSet="([^"]+)"/.exec(hero)?.[1];
  const sizes = /sizes="([^"]+)"/.exec(hero)?.[1];

  it("is responsive, and the homepage preload names exactly the same candidates and sizes", () => {
    expect(srcset).toMatch(/hero-dashboard-800\.webp 800w.*hero-dashboard-1200\.webp 1200w.*hero-dashboard\.webp 2880w/);
    expect(sizes).toBeTruthy();
    expect(vite).toContain(`imagesrcset="${srcset}"`);
    expect(vite).toContain(`imagesizes="${sizes}"`);
  });

  it("has every candidate on disk, at the width it claims, and the small ones are much lighter", () => {
    for (const [file, w] of [["hero-dashboard-800.webp", 800], ["hero-dashboard-1200.webp", 1200], ["hero-dashboard.webp", 2880]] as const) {
      expect(existsSync(`public/stitch/${file}`), file).toBe(true);
      expect(webpSize(`public/stitch/${file}`).w, file).toBe(w);
    }
    const kb = (f: string) => readFileSync(`public/stitch/${f}`).length / 1024;
    expect(kb("hero-dashboard-1200.webp")).toBeLessThan(kb("hero-dashboard.webp") / 3);
    expect(kb("hero-dashboard-800.webp")).toBeLessThan(kb("hero-dashboard-1200.webp"));
  });

  it("keeps the aspect ratio of the original in the smaller copies", () => {
    const o = webpSize("public/stitch/hero-dashboard.webp");
    for (const f of ["hero-dashboard-800.webp", "hero-dashboard-1200.webp"]) {
      const s = webpSize(`public/stitch/${f}`);
      expect(Math.abs(s.w / s.h - o.w / o.h)).toBeLessThan(0.01);
    }
  });
});

describe("feature illustrations", () => {
  const grid = read("src/components/landing/FeaturesGrid.tsx");
  const entries = [...grid.matchAll(/img: "([^"]+)", imgW: (\d+), imgH: (\d+)/g)];

  it("are WebP, exist, and declare their true pixel size (so the browser can reserve space)", () => {
    expect(entries).toHaveLength(8);
    for (const [, src, w, h] of entries) {
      expect(src).toMatch(/\.webp$/);
      const real = webpSize(`public${src}`);
      expect({ w: real.w, h: real.h }, src).toEqual({ w: Number(w), h: Number(h) });
    }
  });

  it("no page still points at the old PNG copies", () => {
    for (const p of ["src/pages/FeaturesPage.tsx", "src/pages/HealthArticlesHub.tsx", "src/pages/PricingPage.tsx", "src/components/landing/FeaturesGrid.tsx"]) {
      expect(read(p), p).not.toMatch(/landing-0[2-9]\.png/);
    }
  });
});

describe("images carry explicit dimensions", () => {
  it("the logos, grid images and avatars set width and height", () => {
    expect(read("src/components/landing/LandingNavbar.tsx")).toMatch(/doctylia-logo\.webp"[^>]*width=\{838\} height=\{298\}/);
    expect(read("src/components/landing/LandingFooter.tsx")).toMatch(/doctylia-logo\.webp"[^>]*width=\{838\} height=\{298\}/);
    // lazy images need an explicit CSS width as well (Chrome flags `w-auto`); 28px tall at 838:298 is 79px wide.
    expect(read("src/components/landing/LandingFooter.tsx")).toMatch(/doctylia-logo\.webp"[^>]*loading="lazy"[^>]*className="h-7 w-\[79px\]"/);
    expect(read("src/components/landing/Testimonials.tsx")).toMatch(/src=\{r\.img\}[^>]*width=\{44\} height=\{44\}/);
    expect(read("src/components/landing/FeaturesGrid.tsx")).toMatch(/width=\{f\.imgW\}\s+height=\{f\.imgH\}/);
  });
});
