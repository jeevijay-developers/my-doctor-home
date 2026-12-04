// Per-page SEO for the static marketing pages. They are client-rendered like the
// rest of the SPA, but the built index.html carries the HOMEPAGE title, description
// and canonical, so without this Googlebot's first look at /about, /terms etc. says
// "I am a copy of the homepage". api/seo.ts serves these through handleSeoRequest
// (kind=page) so each page declares itself.
//
// NOTE: relative imports only - Vercel's bundler does not resolve "@/".
import { escapeHtml, INDEXABLE, NOINDEX, type PageHead } from "./injectHead";

interface StaticPage {
  title: string;
  description: string;
  h1: string;
  /** Extra crawlable HTML (trusted, hand-written here) shown under the h1/description. */
  extraHtml?: string;
  /** Login/signup are not search landing pages; keep them out of the index. */
  index: boolean;
}

export const STATIC_PAGES: Record<string, StaticPage> = {
  "/": {
    title: "Doctor Website & Clinic Management Software | Doctylia",
    description:
      "Get your own doctor website with online appointment booking, live queue, GST billing and patient records. Start a 7-day free trial, no card needed.",
    h1: "Your own website. Your whole clinic. One login.",
    extraHtml:
      "<p>Doctor website, online appointment booking, live queue, GST billing and patient records for clinics in India. Try free for 7 days, no credit card.</p>" +
      "<h2>What Doctylia gives your clinic</h2><ul>" +
      "<li>Your own branded doctor website, with your name, services, timings and reviews</li>" +
      "<li>Online appointment booking, available to patients 24/7</li>" +
      "<li>A live patient queue with tokens for the waiting room</li>" +
      "<li>GST invoices and billing, with digital patient records and prescriptions</li>" +
      "<li>WhatsApp appointment reminders and online consultation</li>" +
      "<li>Online patient payments, with the doctor's share routed to the doctor</li>" +
      "<li>An AI blog writer, analytics, and staff roles and permissions</li></ul>" +
      "<h2>Who it is for</h2><p>Independent doctors and small clinics in India who want one place for their website and their daily clinic work.</p>" +
      '<h2>Explore</h2><ul><li><a href="/clinic-management-software">Clinic management software</a></li><li><a href="/doctor-website">Doctor website builder</a></li>' +
      '<li><a href="/solutions">All solutions</a></li><li><a href="/features">Features</a></li><li><a href="/pricing">Pricing</a></li>' +
      '<li><a href="/doctors">Find a doctor</a></li><li><a href="/health-articles">Health articles by doctors</a></li>' +
      '<li><a href="/demo">Book a demo</a></li><li><a href="/about">About Doctylia</a></li><li><a href="/contact">Contact</a></li></ul>',
    index: true,
  },
  "/about": {
    title: "About Us | Doctylia",
    description:
      "Learn about Doctylia by Jeevijay Technologies, India's AI-powered website builder and clinic management platform for doctors.",
    h1: "About Doctylia",
    index: true,
  },
  "/features": {
    title: "Features | Doctylia",
    description:
      "Doctylia features: branded clinic website, WhatsApp reminders, GST invoices with UPI QR, digital Rx and EMR, AI blog writer, teleconsultation and analytics.",
    h1: "Doctylia Features",
    index: true,
  },
  "/pricing": {
    title: "Pricing | Doctylia",
    description:
      "Simple monthly plans for doctors on Doctylia. Start a 7-day free trial, then pick Pro or Premium, or request a custom plan.",
    h1: "Doctylia Pricing",
    index: true,
  },
  "/contact": {
    title: "Contact Us | Doctylia",
    description:
      "Contact the Doctylia team for a live demo, pricing help or support. Send an enquiry and we reply within 24 hours, Monday to Saturday.",
    h1: "Contact Doctylia",
    index: true,
  },
  "/demo": {
    title: "Book a Demo | Doctylia",
    description:
      "Book a live demo of Doctylia: pick a date and any time from 10 AM to 7 PM IST and see the booking website, appointments, patient records and billing.",
    h1: "Book a demo of Doctylia",
    index: true,
  },
  "/terms": {
    title: "Terms of Service | Doctylia",
    description:
      "The terms that govern the use of Doctylia's website builder, online appointment booking and practice-management platform for doctors in India.",
    h1: "Terms of Service",
    index: true,
  },
  "/privacy": {
    title: "Privacy Policy | Doctylia",
    description: "How Doctylia collects, uses and protects the personal information of doctors, clinic staff and patients.",
    h1: "Privacy Policy",
    index: true,
  },
  "/refund-policy": {
    title: "Refund Policy | Doctylia",
    description: "Doctylia's refund and cancellation policy for doctor subscription plans and online patient payments.",
    h1: "Refund Policy",
    index: true,
  },
  "/auth": {
    title: "Doctor & Staff Login | Doctylia",
    description: "Log in to Doctylia or create a doctor account to manage your clinic website, appointments and patients.",
    h1: "Doctor & Staff Login",
    index: false,
  },
};

/** Static pages served `noindex`; kept out of the sitemap. */
export const NOINDEX_STATIC_PATHS: readonly string[] = Object.entries(STATIC_PAGES)
  .filter(([, page]) => !page.index)
  .map(([path]) => path);

export function isStaticPagePath(path: string | null | undefined): path is string {
  return !!path && Object.prototype.hasOwnProperty.call(STATIC_PAGES, path);
}

export function buildStaticPageHead(origin: string, path: string): PageHead | null {
  if (!isStaticPagePath(path)) return null;
  const page = STATIC_PAGES[path];
  return {
    title: page.title,
    description: page.description,
    canonical: `${origin}${path}`,
    robots: page.index ? INDEXABLE : NOINDEX,
    bodyHtml: `<main><h1>${escapeHtml(page.h1)}</h1>${page.extraHtml ?? `<p>${escapeHtml(page.description)}</p>`}</main>`,
  };
}
