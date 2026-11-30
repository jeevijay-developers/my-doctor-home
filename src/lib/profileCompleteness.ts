// How complete a doctor's (or the clinic's) profile is. A clinic has one website; each doctor's bio
// and photo are shown on it. Pure, so the Doctors page, Settings, the doctor's self-edit card and the
// dashboard nudge all say the same thing.

/**
 * A sensible minimum for a bio (whitespace collapsed): a couple of sentences. This is a "good
 * minimum" for the checklist only; it is NOT an indexing threshold (there are no per-doctor pages).
 */
export const MIN_BIO_CHARS = 60;

export const bioLength = (bio?: string | null): number => (bio ?? "").replace(/\s+/g, " ").trim().length;

export interface PractitionerProfileLike {
  display_name?: string | null;
  photo_url?: string | null;
  bio?: string | null;
  specialization?: string | null;
  qualifications?: string | null;
  experience_years?: number | null;
  consultation_fee?: number | null;
  registration_number?: string | null;
}

export type CompletenessKey =
  | "photo" | "bio" | "specialization" | "qualifications" | "experience" | "fee" | "registration";

export interface MissingItem {
  key: CompletenessKey;
  /** Friendly text for a checklist ("Add a photo"). */
  label: string;
}

export interface ProfileCompleteness {
  percent: number;
  done: number;
  total: number;
  missing: MissingItem[];
  /** The bio is at least MIN_BIO_CHARS long. */
  hasGoodBio: boolean;
}

const text = (v?: string | null) => (v ?? "").trim().length > 0;

export function practitionerCompleteness(p: PractitionerProfileLike): ProfileCompleteness {
  const len = bioLength(p.bio);
  const hasGoodBio = len >= MIN_BIO_CHARS;
  const checks: [CompletenessKey, boolean, string][] = [
    ["photo", text(p.photo_url), "Add a photo"],
    [
      "bio",
      hasGoodBio,
      len === 0
        ? `Write a bio (at least ${MIN_BIO_CHARS} characters)`
        : `Make your bio longer (${len} of ${MIN_BIO_CHARS} characters)`,
    ],
    ["specialization", text(p.specialization), "Add a specialization"],
    ["qualifications", text(p.qualifications), "Add qualifications"],
    ["experience", p.experience_years != null && p.experience_years > 0, "Add years of experience"],
    ["fee", p.consultation_fee != null, "Set a consultation fee"],
    ["registration", text(p.registration_number), "Add a registration number"],
  ];
  const done = checks.filter(([, ok]) => ok).length;
  return {
    percent: Math.round((done / checks.length) * 100),
    done,
    total: checks.length,
    missing: checks.filter(([, ok]) => !ok).map(([key, , label]) => ({ key, label })),
    hasGoodBio,
  };
}

/** Short chip text for a doctor row. */
export function completenessChipLabel(c: ProfileCompleteness): string {
  return c.hasGoodBio ? `Profile ${c.percent}%` : "Add a bio so patients know you";
}

/** One line under the chip when the bio is short or missing, or null. */
export function bioNote(c: ProfileCompleteness): string | null {
  return c.hasGoodBio ? null : "This bio is shown on your clinic website.";
}

export interface ClinicProfileLike {
  clinicName?: string | null;
  address?: string | null;
  phone?: string | null;
  heroPhotoUrl?: string | null;
  aboutText?: string | null;
  hasWorkingHours?: boolean;
}

export function clinicCompleteness(c: ClinicProfileLike) {
  const checks: [string, boolean, string][] = [
    ["clinic_name", text(c.clinicName), "Add the clinic name"],
    ["address", text(c.address), "Add the clinic address"],
    ["phone", text(c.phone), "Add a clinic phone number"],
    ["hero_photo", text(c.heroPhotoUrl), "Add a clinic photo"],
    ["about", text(c.aboutText), "Write about your clinic"],
    ["hours", !!c.hasWorkingHours, "Set opening hours"],
  ];
  const done = checks.filter(([, ok]) => ok).length;
  return {
    percent: Math.round((done / checks.length) * 100),
    done,
    total: checks.length,
    missing: checks.filter(([, ok]) => !ok).map(([key, , label]) => ({ key, label })),
  };
}

/** Doctors of a multi-doctor clinic whose bio is short or whose profile is under 60%. */
export function doctorsNeedingProfileWork<T extends PractitionerProfileLike & { id: string; is_active?: boolean | null }>(
  active: T[],
): T[] {
  if (active.length < 2) return [];
  return active.filter((p) => {
    if (p.is_active === false) return false;
    const c = practitionerCompleteness(p);
    return !c.hasGoodBio || c.percent < 60;
  });
}

export const profileNudgeKey = (clinicId: string) => `doctylia:doctor-profiles-nudge-dismissed:${clinicId}`;

export function isProfileNudgeDismissed(clinicId: string): boolean {
  try {
    return window.localStorage.getItem(profileNudgeKey(clinicId)) === "1";
  } catch {
    return false;
  }
}

export function dismissProfileNudge(clinicId: string): void {
  try {
    window.localStorage.setItem(profileNudgeKey(clinicId), "1");
  } catch {
    /* private mode: the card simply shows again */
  }
}
