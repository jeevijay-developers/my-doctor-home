// "Fill from my clinic details" for a team clinic's About text. Deterministic and plain text: only facts the
// clinic already holds (name, city, the active doctors' specialties, how many doctors), no superlatives and
// nothing invented. Missing data is left out. Same style as doctorBio.ts.
import { CLINIC_ABOUT_LIMIT } from "./clinicSiteText";

export const CLINIC_ABOUT_MAX = CLINIC_ABOUT_LIMIT;
const MAX_SPECIALTIES = 5;

export interface ClinicAboutInput {
  clinicName?: string | null;
  city?: string | null;
  specialties?: Array<string | null | undefined> | null;
  doctorCount?: number | null;
}

const clean = (v: unknown, max: number): string =>
  v == null
    ? ""
    : String(v)
        .replace(/<\/?[a-z][^>]*>/gi, " ")
        // eslint-disable-next-line no-control-regex
        .replace(new RegExp("[\u0000-\u001f\u007f\u2028\u2029]+", "g"), " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
        .trim();

const join = (items: string[]): string =>
  items.length <= 1 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export function buildClinicAbout(input: ClinicAboutInput): string {
  const name = clean(input.clinicName, 120);
  const city = clean(input.city, 80);
  const seen = new Set<string>();
  const specs: string[] = [];
  for (const raw of input.specialties ?? []) {
    const s = clean(raw, 80);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    specs.push(s);
    if (specs.length === MAX_SPECIALTIES) break;
  }
  const count = Number.isFinite(input.doctorCount) ? Math.max(0, Math.floor(input.doctorCount as number)) : 0;

  const out: string[] = [];
  if (name) out.push(city ? `${name} is a clinic in ${city}.` : `${name} is a clinic.`);
  else if (city) out.push(`Our clinic is in ${city}.`);

  if (count >= 2 && specs.length) out.push(`Our team of ${count} doctors covers ${join(specs)}.`);
  else if (count >= 2) out.push(`Our team has ${count} doctors.`);
  else if (specs.length) out.push(`Our doctors cover ${join(specs)}.`);

  if (!out.length) return "";
  out.push("You can book an appointment online on this website.");
  return out.join(" ").slice(0, CLINIC_ABOUT_MAX).trim();
}
