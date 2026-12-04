import { Suspense, lazy, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import LandingNavbar from "@/components/landing/LandingNavbar";
import LandingHero from "@/components/landing/LandingHero";

const LANDING_TITLE = "Doctor Website & Clinic Management Software | Doctylia";
const LANDING_DESCRIPTION =
  "Get your own doctor website with online appointment booking, live queue, GST billing and patient records. Start a 7-day free trial, no card needed.";

// Everything below the hero is its own chunk, requested right after the hero has painted (see below).
// One shared import, so the sections and the footer always come from a single request.
let belowFold: Promise<typeof import("./LandingBelowFold")> | undefined;
const loadBelowFold = () => (belowFold ??= import("./LandingBelowFold"));
const LandingSections = lazy(() => loadBelowFold().then((m) => ({ default: m.LandingSections })));
const LandingFooterBlock = lazy(() => loadBelowFold().then((m) => ({ default: m.LandingFooterBlock })));

function upsertMeta(selector: string, attr: "name" | "property", key: string, content: string) {
  let el = document.querySelector(selector) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(href: string) {
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", href);
}

const LandingPage = () => {
  const location = useLocation();

  useEffect(() => {
    document.title = LANDING_TITLE;
    const canonicalUrl = `${window.location.origin}/`;
    upsertCanonical(canonicalUrl);
    upsertMeta('meta[name="description"]', "name", "description", LANDING_DESCRIPTION);
    upsertMeta('meta[property="og:title"]', "property", "og:title", LANDING_TITLE);
    upsertMeta('meta[property="og:description"]', "property", "og:description", LANDING_DESCRIPTION);
    upsertMeta('meta[property="og:url"]', "property", "og:url", canonicalUrl);
    upsertMeta('meta[property="og:type"]', "property", "og:type", "website");
    upsertMeta('meta[name="twitter:title"]', "name", "twitter:title", LANDING_TITLE);
    upsertMeta('meta[name="twitter:description"]', "name", "twitter:description", LANDING_DESCRIPTION);
  }, []);

  // Load the rest of the page only after the hero has painted, so its code and the hero image never compete.
  const [showRest, setShowRest] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShowRest(true), 0);
    return () => clearTimeout(timer);
  }, []);

  // Nav links may arrive here from another page as "/#section" - react-router
  // doesn't auto-scroll to a hash on navigation the way a full page load
  // does, so do it ourselves once the section elements exist. The sections load a moment after the hero,
  // so keep looking for the target for a few seconds instead of giving up after one try.
  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.slice(1);
    let tries = 0;
    const timer = setInterval(() => {
      const el = document.getElementById(id);
      if (el) {
        clearInterval(timer);
        el.scrollIntoView({ behavior: "smooth" });
      } else if (++tries >= 50) {
        clearInterval(timer);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [location.hash]);

  return (
    <div className="landing-page min-h-screen overflow-x-hidden">
      <LandingNavbar />
      <main>
        <LandingHero />
        {showRest && (
          <Suspense fallback={<div className="min-h-screen" aria-hidden="true" />}>
            <LandingSections />
          </Suspense>
        )}
      </main>
      {showRest && (
        <Suspense fallback={null}>
          <LandingFooterBlock />
        </Suspense>
      )}
    </div>
  );
};

export default LandingPage;
