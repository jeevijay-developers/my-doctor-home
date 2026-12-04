import { Link, useLocation } from "react-router-dom";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import LandingNavbar from "@/components/landing/LandingNavbar";
import LandingFooter from "@/components/landing/LandingFooter";
import { useDocumentHead } from "@/hooks/useDocumentHead";
import { DIRECTORY_HIDDEN } from "@/lib/siteSwitches";
import {
  COMPARISON_NOTE,
  MARKETING_GROUP_TITLES,
  MARKETING_UPDATED_LABEL,
  getMarketingPage,
  marketingPagesInGroup,
  type MarketingGroup,
} from "@/lib/seo/marketingPages";
import NotFound from "./NotFound";

const EXTRA_LINKS: Record<string, string> = {
  "/pricing": "Pricing",
  "/doctors": "Find a doctor",
  "/health-articles": "Health articles by doctors",
  "/features": "Features",
};

/** Renders any page defined in src/lib/seo/marketingPages.ts, chosen by the current URL. */
const MarketingPage = () => {
  const { pathname } = useLocation();
  const page = getMarketingPage(pathname.replace(/\/+$/, "") || "/");

  useDocumentHead({
    title: page?.title ?? "Not found | Doctylia",
    description: page?.description ?? "",
    canonical: `${window.location.origin}${page?.path ?? pathname}`,
    robots: page ? "index, follow, max-image-preview:large" : "noindex, nofollow",
  });

  if (!page) return <NotFound />;

  const related = page.related.filter((p) => getMarketingPage(p) || (EXTRA_LINKS[p] && !(DIRECTORY_HIDDEN && p === "/doctors")));

  return (
    <div className="landing-page min-h-screen overflow-x-hidden bg-background">
      <LandingNavbar />
      <main className="mx-auto max-w-4xl px-4 pb-16 pt-28 md:pt-32">
        <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted-foreground">
          <Link to="/" className="hover:text-royal">Doctylia</Link>
          {page.group !== "hub" && <> / <Link to="/solutions" className="hover:text-royal">Solutions</Link></>} / {page.label}
        </nav>
        <h1 className="font-heading text-3xl font-bold leading-tight text-navy md:text-5xl">{page.h1}</h1>
        <p className="mt-5 text-base leading-7 text-muted-foreground md:text-lg">{page.lead}</p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Link
            to="/auth?mode=signup"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-royal px-6 py-3 font-heading font-semibold text-white shadow-md hover:bg-primary"
          >
            <Sparkles className="h-5 w-5" /> Start 7-Day Free Trial
          </Link>
          <Link
            to="/demo"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-card px-6 py-3 font-heading font-semibold text-navy shadow-sm hover:bg-secondary"
          >
            Book a demo <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {page.group === "hub" ? (
          (Object.keys(MARKETING_GROUP_TITLES) as Array<keyof typeof MARKETING_GROUP_TITLES>).map((g) => (
            <section key={g} className="mt-12">
              <h2 className="font-heading text-2xl font-bold text-navy">{MARKETING_GROUP_TITLES[g]}</h2>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {marketingPagesInGroup(g as MarketingGroup).map((p) => (
                  <li key={p.path}>
                    <Link to={p.path} className="block rounded-lg border border-border bg-card px-4 py-3 text-sm font-medium text-navy hover:border-royal hover:text-royal">
                      {p.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))
        ) : (
          page.sections.map((s) => (
            <section key={s.h2} className="mt-12">
              <h2 className="font-heading text-2xl font-bold text-navy">{s.h2}</h2>
              {s.paragraphs?.map((t) => (
                <p key={t} className="mt-3 leading-7 text-muted-foreground">{t}</p>
              ))}
              {s.bullets && (
                <ul className="mt-4 space-y-3">
                  {s.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-2.5 text-navy">
                      <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))
        )}

        {page.faq && page.faq.length > 0 && (
          <section className="mt-12">
            <h2 className="font-heading text-2xl font-bold text-navy">Common questions</h2>
            <div className="mt-4 space-y-5">
              {page.faq.map((f) => (
                <div key={f.q}>
                  <h3 className="font-heading text-lg font-semibold text-navy">{f.q}</h3>
                  <p className="mt-1 leading-7 text-muted-foreground">{f.a}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {related.length > 0 && (
          <section className="mt-12">
            <h2 className="font-heading text-2xl font-bold text-navy">Related</h2>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {related.map((p) => (
                <li key={p}>
                  <Link to={p} className="block rounded-lg border border-border bg-card px-4 py-3 text-sm font-medium text-navy hover:border-royal hover:text-royal">
                    {getMarketingPage(p)?.label ?? EXTRA_LINKS[p]}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {page.comparison && <p className="mt-10 text-xs leading-5 text-muted-foreground">{COMPARISON_NOTE}</p>}
        <p className="mt-6 text-xs text-muted-foreground">Last updated {MARKETING_UPDATED_LABEL}.</p>
      </main>
      <LandingFooter />
    </div>
  );
};

export default MarketingPage;
