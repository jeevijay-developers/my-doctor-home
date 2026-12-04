import TrustBar from "@/components/landing/TrustBar";
import FeaturesGrid from "@/components/landing/FeaturesGrid";
import BeforeAfter from "@/components/landing/BeforeAfter";
import Specialties from "@/components/landing/Specialties";
import DemoBanner from "@/components/landing/DemoBanner";
import CaseStudies from "@/components/landing/CaseStudies";
import PricingSection from "@/components/landing/PricingSection";
import Testimonials from "@/components/landing/Testimonials";
import FAQ, { LANDING_FAQS } from "@/components/landing/FAQ";
import CTABanner from "@/components/landing/CTABanner";
import LandingFooter from "@/components/landing/LandingFooter";
import AnimatedSection from "@/components/landing/AnimatedSection";
import { jsonLdScript } from "@/lib/jsonLd";

// Everything on the homepage below the hero. It is a separate chunk on purpose: it pulls in the animation,
// carousel, accordion, tabs and database code, which used to block the hero from painting. LandingPage loads
// it right after the first paint.

// Structured data must match the FAQ answers visible on the page.
const LANDING_FAQ_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: LANDING_FAQS.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
};

/** The sections between the hero and the footer. Rendered inside LandingPage's single <main>. */
export const LandingSections = () => (
  <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(LANDING_FAQ_SCHEMA) }} />
    <TrustBar />
    <AnimatedSection>
      <FeaturesGrid />
    </AnimatedSection>
    <AnimatedSection>
      <BeforeAfter />
    </AnimatedSection>
    <AnimatedSection>
      <Specialties />
    </AnimatedSection>
    <AnimatedSection>
      <DemoBanner />
    </AnimatedSection>
    <AnimatedSection>
      <CaseStudies />
    </AnimatedSection>
    <AnimatedSection>
      <PricingSection />
    </AnimatedSection>
    <AnimatedSection>
      <Testimonials />
    </AnimatedSection>
    <AnimatedSection>
      <FAQ />
    </AnimatedSection>
    <CTABanner />
  </>
);

/** Footer, kept in the same chunk so one request brings in both. It sits outside <main>. */
export const LandingFooterBlock = LandingFooter;
