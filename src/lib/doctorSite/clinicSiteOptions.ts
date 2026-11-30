// Optional clinic-site fields of website_settings (logo, clinic story, Doctors section switches and
// wording). The columns may not exist yet (or the generated types may not know them), so everything
// is read defensively from an untyped settings object: absent = undefined = the old behaviour.

export const CLINIC_ABOUT_MAX = 1500;
export const DOCTORS_TITLE_MAX = 80;
export const DOCTORS_SUBTITLE_MAX = 200;

export interface ClinicSiteOptions {
  /** https/http URL of the clinic logo, or "" when none. */
  logoUrl: string;
  /** The clinic's own story (plain text), or "" when none. */
  clinicAbout: string;
  /** false hides the Doctors section and every link to it. Default true. */
  showDoctors: boolean;
  /** Override of the section heading, or "". */
  doctorsTitle: string;
  /** Override of the section intro, or "". */
  doctorsSubtitle: string;
}

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max).trim() : "";

const oneLine = (v: unknown, max: number): string => text(typeof v === "string" ? v.replace(/\s+/g, " ") : v, max);

export function clinicSiteOptions(settings: unknown): ClinicSiteOptions {
  const s = (settings && typeof settings === "object" ? settings : {}) as Record<string, unknown>;
  const logo = typeof s.logo_url === "string" ? s.logo_url.trim() : "";
  return {
    logoUrl: /^https?:\/\//i.test(logo) ? logo : "",
    clinicAbout: text(s.clinic_about, CLINIC_ABOUT_MAX),
    showDoctors: s.show_doctors !== false,
    doctorsTitle: oneLine(s.doctors_title, DOCTORS_TITLE_MAX),
    doctorsSubtitle: oneLine(s.doctors_subtitle, DOCTORS_SUBTITLE_MAX),
  };
}

/** Paragraphs of a plain-text story (separated by blank lines); single line breaks stay inside a paragraph. */
export function storyParagraphs(story: string): string[] {
  return story.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
}
