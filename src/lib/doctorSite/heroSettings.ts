// The hero fields of My Website -> Hero Banner, and how the public site reads them.
// Shared by the admin editor and the site so both agree on what is "the doctor's own".

import {
  doctorName, isDefaultDescription, isDefaultHeadline, PLATFORM_DEFAULT_CLAIMS, siteLabels, trustFacts,
  type DoctorProfileLike, type ReviewLike,
} from "./doctorFacts";

// Wording the platform pre-fills in every new clinic's settings (column defaults). The site
// never shows it (it is not the doctor's own), so the editor shows these fields as empty.
const DEFAULT_LABELS: Record<string, string> = {
  hero_location_label: "clinic location",
  hero_hours_label: "consultation",
  hero_primary_button_label: "book appointment",
  hero_secondary_button_label: "call now",
  hero_directions_label: "get directions",
};

type HeroSettingsLike = Record<string, unknown> & {
  hero_headline_line1?: string | null;
  hero_headline_line2?: string | null;
  hero_description?: string | null;
  hero_stat_text?: string | null;
};

/**
 * Blanks the platform's pre-filled hero text, so the editor shows exactly what the site uses:
 * an empty field means "use the automatic text", anything typed appears on the site.
 */
export function withoutPlatformDefaults<T extends HeroSettingsLike>(settings: T): T {
  const next: HeroSettingsLike = { ...settings };
  if (isDefaultHeadline(next.hero_headline_line1, next.hero_headline_line2)) {
    next.hero_headline_line1 = "";
    next.hero_headline_line2 = "";
  }
  if (isDefaultDescription(next.hero_description)) next.hero_description = "";
  if (PLATFORM_DEFAULT_CLAIMS.has(String(next.hero_stat_text ?? "").trim().toLowerCase())) next.hero_stat_text = "";
  for (const [key, value] of Object.entries(DEFAULT_LABELS)) {
    if (String(next[key] ?? "").trim().toLowerCase() === value) next[key] = "";
  }
  return next as T;
}

type HeroProfileLike = NonNullable<DoctorProfileLike> & { specialization?: string | null; locality?: string | null };

/** The hero description the site shows while the doctor has not written their own. */
export function automaticHeroDescription(profile: HeroProfileLike | null | undefined): string {
  const specialty = (profile?.specialization ?? "").trim();
  const place = (profile?.locality || profile?.city || "").trim();
  return [
    specialty ? `${specialty}${place ? ` in ${place}` : ""}.` : "",
    "Book a clinic visit online in under a minute, no phone call needed.",
  ].filter(Boolean).join(" ");
}

/** Every hero text the site falls back to, so the editor can show it in the boxes. */
export type AutomaticHeroText = {
  hero_headline_line1: string;
  hero_headline_line2: string;
  hero_description: string;
  hero_location_label: string;
  hero_hours_label: string;
  hero_primary_button_label: string;
  hero_secondary_button_label: string;
  hero_directions_label: string;
  hero_stat_text: string;
};

export function automaticHeroText(profile: HeroProfileLike | null | undefined, reviews: ReviewLike[] | null | undefined): AutomaticHeroText {
  const labels = siteLabels(null);
  return {
    hero_headline_line1: doctorName(profile),
    hero_headline_line2: "",
    hero_description: automaticHeroDescription(profile),
    hero_location_label: labels.location,
    hero_hours_label: labels.hours,
    hero_primary_button_label: labels.book,
    hero_secondary_button_label: "Call",
    hero_directions_label: labels.directions,
    hero_stat_text: heroPhotoBadge({}, trustFacts(profile, reviews))?.value ?? "",
  };
}

const AUTO_KEYS: (keyof AutomaticHeroText)[] = [
  "hero_headline_line1", "hero_headline_line2", "hero_description", "hero_location_label", "hero_hours_label",
  "hero_primary_button_label", "hero_secondary_button_label", "hero_directions_label", "hero_stat_text",
];

const same = (a: unknown, b: string) => String(a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

/** Fills blank hero fields with the text the site shows now (only fields the settings carry). */
export function prefillHeroText<T extends Record<string, unknown>>(settings: T, auto: AutomaticHeroText): T {
  const next: Record<string, unknown> = { ...settings };
  const blank = (k: string) => k in next && !String(next[k] ?? "").trim();
  if (blank("hero_headline_line1") && blank("hero_headline_line2")) next.hero_headline_line1 = auto.hero_headline_line1;
  for (const k of AUTO_KEYS) {
    if (k === "hero_headline_line1" || k === "hero_headline_line2") continue;
    if (blank(k)) next[k] = auto[k];
  }
  return next as T;
}

/** Turns text that equals the automatic wording back into "blank = automatic", so nothing generated is stored. */
export function stripAutomaticHeroText<T extends Record<string, unknown>>(settings: T, auto: AutomaticHeroText): T {
  const next: Record<string, unknown> = { ...settings };
  if (auto.hero_headline_line1 && same(next.hero_headline_line1, auto.hero_headline_line1) && !String(next.hero_headline_line2 ?? "").trim()) {
    next.hero_headline_line1 = "";
  }
  for (const k of AUTO_KEYS) {
    if (k === "hero_headline_line1" || k === "hero_headline_line2") continue;
    if (k in next && auto[k] && same(next[k], auto[k])) next[k] = "";
  }
  return next as T;
}

export type HeroBadge = { value: string; label: string; icon: string };

/**
 * The floating badge on the hero photo: the doctor's own badge text when they wrote one,
 * else their rating, else their experience. Null when the doctor switched the badge off.
 */
export function heroPhotoBadge(
  settings: { show_hero_stat_badge?: boolean | null; hero_stat_text?: string | null; hero_stat_icon?: string | null } | null | undefined,
  facts: { id: string; value: string; label: string }[],
): HeroBadge | null {
  if (settings?.show_hero_stat_badge === false) return null;
  const own = String(settings?.hero_stat_text ?? "").trim();
  if (own && !PLATFORM_DEFAULT_CLAIMS.has(own.toLowerCase())) {
    return { value: own, label: "", icon: settings?.hero_stat_icon || "Award" };
  }
  const rating = facts.find((f) => f.id === "rating");
  if (rating) return { value: `${rating.value} / 5`, label: rating.label, icon: "Star" };
  const experience = facts.find((f) => f.id === "experience");
  if (experience) return { value: experience.value, label: "Experience", icon: "Award" };
  return null;
}

// --- Live preview: My Website sends unsaved settings to the preview frame. ---------------

export const PREVIEW_SETTINGS_MESSAGE = "doctylia:preview-settings";

export type PreviewSettingsMessage = { type: typeof PREVIEW_SETTINGS_MESSAGE; slug: string; settings: Record<string, unknown> };

/** Accepts only our own message, from the page that framed us, on the same site. */
export function readPreviewMessage(event: MessageEvent, slug: string | undefined): Record<string, unknown> | null {
  if (typeof window === "undefined" || window.parent === window) return null;
  if (event.origin !== window.location.origin || event.source !== window.parent) return null;
  const data = event.data as Partial<PreviewSettingsMessage> | null;
  if (!data || data.type !== PREVIEW_SETTINGS_MESSAGE || !slug || data.slug !== slug) return null;
  return data.settings && typeof data.settings === "object" ? data.settings : null;
}
