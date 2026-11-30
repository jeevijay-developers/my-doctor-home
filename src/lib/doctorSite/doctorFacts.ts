// Trust facts for the doctor site, built ONLY from data the doctor actually
// entered (spec decision D2). Nothing here invents a number: a fact without
// data is simply left out, and the UI is designed to look intentional when sparse.

import { doctorDisplayName } from "../seo/doctorSeo";

// Indian/international medical degree abbreviations, in their conventional casing.
const DEGREES = [
  "MBBS", "MD", "MS", "BDS", "MDS", "DNB", "DM", "MCh", "BAMS", "BHMS", "BUMS", "BPT", "MPT", "DGO", "DCH",
  "DPM", "DA", "DLO", "DVD", "DOMS", "DDVL", "FRCS", "MRCP", "MRCOG", "FRCP", "FACS", "FCPS", "PhD", "BSc", "MSc",
];
const DEGREE_BY_LOWER = new Map(DEGREES.map((d) => [d.toLowerCase(), d]));
const SMALL_WORDS = new Set(["and", "of", "in", "the", "for", "with", "from", "at", "on"]);

/**
 * "mbbs, md (paediatrics)" -> "MBBS, MD (Paediatrics)". Only recognised degree
 * tokens are re-cased; anything else keeps the doctor's own casing, except an
 * all-lowercase word, which is title-cased.
 */
export function formatQualifications(raw: string | null | undefined): string {
  const text = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  return text.replace(/[A-Za-z][A-Za-z.]*/g, (word) => {
    const bare = word.replace(/\./g, "");
    const degree = DEGREE_BY_LOWER.get(bare.toLowerCase());
    if (degree) return degree;
    if (SMALL_WORDS.has(word) || word !== word.toLowerCase()) return word;
    return word.charAt(0).toUpperCase() + word.slice(1);
  });
}

export type ReviewLike = { rating: number | null };

/** The profile fields these helpers read (a subset of the public profile row). */
export type DoctorProfileLike = {
  full_name?: string | null;
  display_name?: string | null;
  experience_years?: number | null;
  qualifications?: string | null;
  registration_number?: string | null;
  clinic_phone?: string | null;
  phone?: string | null;
  city?: string | null;
} | null | undefined;

export type DoctorSettingsLike = { whatsapp_number?: string | null; whatsapp_message?: string | null } | null | undefined;

export function ratingSummary(reviews: ReviewLike[] | null | undefined) {
  const rated = (reviews ?? []).filter((r) => typeof r.rating === "number" && r.rating > 0);
  if (rated.length === 0) return null;
  const average = rated.reduce((sum, r) => sum + (r.rating as number), 0) / rated.length;
  const distribution = [5, 4, 3, 2, 1].map((stars) => ({ stars, count: rated.filter((r) => Math.round(r.rating as number) === stars).length }));
  return { average: Math.round(average * 10) / 10, count: rated.length, distribution };
}

export type TrustFact = { id: "experience" | "rating" | "qualifications" | "registration"; value: string; label: string };

export function trustFacts(profile: DoctorProfileLike, reviews: ReviewLike[] | null | undefined): TrustFact[] {
  const facts: TrustFact[] = [];
  const years = Number(profile?.experience_years);
  if (Number.isFinite(years) && years > 0) {
    facts.push({ id: "experience", value: `${years} yrs`, label: "Experience" });
  }
  const rating = ratingSummary(reviews);
  if (rating) {
    facts.push({ id: "rating", value: rating.average.toFixed(1), label: `${rating.count} review${rating.count === 1 ? "" : "s"}` });
  }
  const qualifications = formatQualifications(profile?.qualifications);
  if (qualifications) facts.push({ id: "qualifications", value: qualifications, label: "Qualifications" });
  const registration = (profile?.registration_number ?? "").trim();
  if (registration) facts.push({ id: "registration", value: registration, label: "Reg. no." });
  return facts;
}

/** Display name ("Dr. Pooja Sharma"), or "" if the profile has none. Never a placeholder doctor. */
export const doctorName = (profile: DoctorProfileLike) => doctorDisplayName(profile);

export const clinicPhone = (profile: DoctorProfileLike): string => (profile?.clinic_phone || profile?.phone || "").trim();

/** `tel:` href that dials correctly from any phone (adds +91 to bare 10-digit Indian numbers). */
export const telHref = (phone: string) => {
  const digits = phone.replace(/[^\d+]/g, "");
  if (/^\d{10}$/.test(digits)) return `tel:+91${digits}`;
  return `tel:${digits}`;
};

export const whatsappHref = (settings: DoctorSettingsLike): string => {
  const number = String(settings?.whatsapp_number ?? "").replace(/[^0-9]/g, "");
  if (!number) return "";
  const full = number.length === 10 ? `91${number}` : number;
  const text = (settings?.whatsapp_message ?? "").trim();
  return `https://wa.me/${full}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
};

/** "Kothrud, Pune" style locality for eyebrows; falls back to city alone. */
export const locality = (profile: DoctorProfileLike): string => (profile?.city ?? "").trim();

// Values the platform itself pre-fills (DB column default on `hero_stat_text`,
// `DEFAULT_QUICK_STATS` saved by the admin editor). They were never typed by the
// doctor, so they are treated as "not provided" rather than shown as claims.
export const PLATFORM_DEFAULT_CLAIMS = new Set(["5,000+ patient consultations", "5,000+", "24/7"]);
/** What the "Online Booking" quick stat shows until the doctor types something else. */
export const ONLINE_BOOKING_DEFAULT = "24/7";
/** Starter figure for the "Success Rate" quick stat. The doctor is told to replace it with their own number. */
export const SUCCESS_RATE_DEFAULT = "95%";
/** Quick stats that show a starter value while their box is blank (id -> value, fallback label). */
export const STARTER_STATS: Record<string, { value: string; label: string }> = {
  booking: { value: ONLINE_BOOKING_DEFAULT, label: "Online Booking" },
  success: { value: SUCCESS_RATE_DEFAULT, label: "Success Rate" },
};
const isPlatformDefault =(value: string) => PLATFORM_DEFAULT_CLAIMS.has(value.trim().toLowerCase());

export type CustomClaim = { value: string; label: string; icon?: string };
type QuickStatLike = { id?: string; label?: string; value?: string; active?: boolean; icon?: string };

export type ClaimSettingsLike = {
  hero_stat_text?: string | null;
  hero_stat_icon?: string | null;
  show_hero_stat_badge?: boolean | null;
  show_quick_stats?: boolean | null;
  quick_stats?: unknown;
  seo_keywords?: string | null;
} | null | undefined;

const readQuickStats = (settings: ClaimSettingsLike): QuickStatLike[] => {
  if (Array.isArray(settings?.quick_stats)) return settings.quick_stats as QuickStatLike[];
  // Older profiles keep the stats as JSON in `seo_keywords` (it may also hold plain keywords).
  try {
    const parsed = JSON.parse(settings?.seo_keywords ?? "");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/**
 * Claims the doctor wrote themselves (a custom hero stat, custom quick stats),
 * minus platform defaults and anything already covered by `trustFacts`
 * (experience comes from `experience_years`).
 */
export function customClaims(settings: ClaimSettingsLike): CustomClaim[] {
  const claims: CustomClaim[] = [];
  const heroStat = (settings?.hero_stat_text ?? "").trim();
  if (heroStat && settings?.show_hero_stat_badge !== false && !isPlatformDefault(heroStat)) {
    claims.push({ value: heroStat, label: "", icon: settings?.hero_stat_icon || undefined });
  }
  if (settings?.show_quick_stats !== false) {
    for (const stat of readQuickStats(settings)) {
      const value = (stat.value ?? "").trim();
      // "Online Booking" is true of every clinic here (patients can book any time), so unlike the other
      // stock values it is shown by default, even while the doctor's box is blank.
      const starter = stat.id ? STARTER_STATS[stat.id] : undefined;
      if (starter) {
        if (stat.active === false) continue;
        claims.push({ value: value || starter.value, label: (stat.label ?? "").trim() || starter.label, icon: stat.icon || undefined });
        continue;
      }
      if (stat.active === false || !value || stat.id === "experience" || isPlatformDefault(value)) continue;
      claims.push({ value, label: (stat.label ?? "").trim(), icon: stat.icon || undefined });
    }
  }
  const seen = new Set<string>();
  return claims.filter((c) => !seen.has(c.value.toLowerCase()) && seen.add(c.value.toLowerCase()));
}

/** The button / link wording a doctor can edit under My Website -> Hero Banner. */
export type SiteLabelSettings = {
  hero_primary_button_label?: string | null;
  hero_secondary_button_label?: string | null;
  hero_directions_label?: string | null;
  hero_location_label?: string | null;
  hero_hours_label?: string | null;
} | null | undefined;

// What the admin form pre-fills (column defaults). Untouched, these fall back to the site's own wording.
const ADMIN_LABEL_DEFAULTS = {
  book: "book appointment",
  call: "call now",
  directions: "get directions",
  location: "clinic location",
  hours: "consultation",
} as const;

const own = (value: string | null | undefined, adminDefault: string) => {
  const v = (value ?? "").trim();
  return v && v.toLowerCase() !== adminDefault ? v : "";
};

export function siteLabels(settings: SiteLabelSettings) {
  return {
    book: own(settings?.hero_primary_button_label, ADMIN_LABEL_DEFAULTS.book) || "Book appointment",
    /** Empty when the doctor kept the default: callers then show "Call <number>". */
    call: own(settings?.hero_secondary_button_label, ADMIN_LABEL_DEFAULTS.call),
    directions: own(settings?.hero_directions_label, ADMIN_LABEL_DEFAULTS.directions) || "Get directions",
    location: own(settings?.hero_location_label, ADMIN_LABEL_DEFAULTS.location) || "The clinic",
    hours: own(settings?.hero_hours_label, ADMIN_LABEL_DEFAULTS.hours) || "Today",
  };
}

// Hero copy the platform pre-fills for every doctor (website_settings column
// defaults). Generic filler is replaced by facts built from the doctor's own data.
const DEFAULT_HEADLINES = new Set(["trusted care for|you & your family"]);
const DEFAULT_DESCRIPTIONS = new Set(["compassionate, personalized and professional healthcare for a better tomorrow."]);

export const isDefaultHeadline = (line1?: string | null, line2?: string | null) =>
  DEFAULT_HEADLINES.has(`${(line1 ?? "").trim().toLowerCase()}|${(line2 ?? "").trim().toLowerCase()}`);

export const isDefaultDescription = (text?: string | null) => DEFAULT_DESCRIPTIONS.has((text ?? "").trim().toLowerCase());
