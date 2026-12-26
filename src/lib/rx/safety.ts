// Prescribing safety checks that need no server (pure code, no React, no Supabase). The alerts only inform:
// nothing here stops a prescription from being saved.
import { normalizeMedicineName } from "@/lib/pharmacy/dispenseMatch";
import { formatIstDate } from "@/lib/istDate";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

export type AlertTier = "block" | "warn" | "info";

export type Alert = {
  tier: AlertTier;
  code: string;
  /** Index of the medicine in the lines that were checked. */
  line?: number;
  message: string;
  /** Which check raised it. */
  source: string;
};

export type SafetyLine = Pick<MedicineItem, "name" | "strength" | "drug_id" | "generic">;

/** A row of patient_medications. */
export type CurrentMedicine = { medicine_name: string; status: string; end_date?: string | null };

const SOURCE = "duplicate_therapy";
// A whole strength with what it is measured in: "100 units/ml", "125 mg/5 ml", "100 mcg per puff", "1% w/w". It goes
// before the text is split on "/", or the unit underneath would count as another ingredient.
const PER = "(?:ml|gm?|kg|hrs?|hours?|day|min|dose|puff|actuation|spray|vial|l(?![\\s-]*[a-z]))";
const STRENGTH = new RegExp(
  "\\b\\d[\\d,]*(?:\\.\\d+)?[\\s-]*(?:(?:million|lakh|lac)\\s+)?" +
  "(?:%(?:\\s*\\(?[wv]\\s*/\\s*[wv]\\)?)?|[wv]\\s*/\\s*[wv]|mg|mcg|[µμu]g|ng|gm?|ml|i\\.?u\\.?|units?|u|meq|mmol|puffs?|doses?|actuations?)(?![a-z0-9])" +
  `(?:\\s*(?:/|\\bper\\b)\\s*(?:\\d+(?:\\.\\d+)?\\s*)?${PER}(?![a-z0-9-]))*`,
  "g",
);
// Insulin concentration: "U-100", "U40".
const INSULIN_UNITS = /\bu[\s-]?(?:40|100|200|300|500)\b/g;
// "Vitamin B 12": the number is part of the name (strengths are already gone).
const VITAMIN_NUMBER = /\b(vit(?:amin)?\.?\s*[a-z])[\s-]+(\d{1,2})\b(?!\.\d)/g;
// "60K" (60,000 IU): normalizeMedicineName would keep the K.
const THOUSANDS = /\b\d+(?:\.\d+)?k\b/g;

/** "Clavulanic acid 125 mg / Amoxicillin" -> "amoxicillin + clavulanic acid". Every ingredient is kept, so a combination never equals one of its parts. */
const textKey = (text: string): string => {
  const plain = text.trim().replace(/\s+/g, " ").toLowerCase();
  const parts = plain
    .replace(STRENGTH, " ")
    .replace(INSULIN_UNITS, " ")
    .replace(THOUSANDS, " ")
    .replace(VITAMIN_NUMBER, "$1$2")
    .split(/[+/&,]|\band\b|\bwith\b/)
    .map(normalizeMedicineName)
    .filter(Boolean);
  // A name in another script has no letters left after normalising: compare it as written.
  return parts.sort().join(" + ") || plain;
};

const genericOf = (l: SafetyLine) => (l.generic ?? "").trim();

/** What the medicine contains, for comparison: its generic, else its name without form words and strength. */
export const ingredientKey = (l: SafetyLine): string => textKey(genericOf(l) || l.name);

/** Every way the line may have been written elsewhere: its generic, its name, and its name followed by its strength. */
const writtenKeys = (l: SafetyLine): string[] => [
  ingredientKey(l),
  textKey(l.name),
  // "Glycomet" + "500 mg SR" is recorded on the patient's list as one text.
  l.name.trim() ? textKey(`${l.name} ${l.strength}`) : "",
].filter(Boolean);

const sameIngredient = (a: SafetyLine, b: SafetyLine): boolean => {
  if (genericOf(a) && genericOf(b)) return ingredientKey(a) === ingredientKey(b);
  // One side was typed by hand, so its name may be the other's generic or its brand.
  const keys = writtenKeys(b);
  return writtenKeys(a).some((k) => keys.includes(k));
};

const drugId = (l: SafetyLine) => (l.drug_id ?? "").toLowerCase();
const sameMedicine = (a: SafetyLine, b: SafetyLine): boolean =>
  (drugId(a) !== "" && drugId(a) === drugId(b)) || sameIngredient(a, b);

const label = (l: SafetyLine): string => {
  const name = l.name.trim() || genericOf(l);
  const strength = l.strength.trim();
  return strength && !name.toLowerCase().endsWith(strength.toLowerCase()) ? `${name} ${strength}` : name;
};

const slipMessage = (a: SafetyLine, b: SafetyLine): string => {
  if (label(a).toLowerCase() === label(b).toLowerCase()) return `${label(a)} is on this prescription more than once.`;
  const generic = genericOf(a) || genericOf(b);
  return `${label(a)} and ${label(b)} are the same medicine${generic ? ` (${generic})` : ""}.`;
};

/**
 * The same medicine twice on the slip (warn), and medicines on the patient's active list (info).
 * `today` is the clinic's date, yyyy-MM-dd: a prescribed course stays "active" on the list after its end date,
 * so it is still reported but not as something the patient is taking now.
 */
export function findDuplicateTherapy(lines: SafetyLine[], currentMedicines: CurrentMedicine[], today: string): Alert[] {
  const alerts: Alert[] = [];
  lines.forEach((l, i) => {
    const first = lines.slice(0, i).find((other) => sameMedicine(other, l));
    if (first) alerts.push({ tier: "warn", code: "DUPLICATE_ON_SLIP", line: i, message: slipMessage(first, l), source: SOURCE });
  });

  const active = currentMedicines.filter((m) => m.status === "active");
  const ended = (m: CurrentMedicine) => !!m.end_date && m.end_date < today;
  const told = new Set<string>();
  lines.forEach((l, i) => {
    const matches = active.filter((m) => sameIngredient(l, { name: m.medicine_name, strength: "" }));
    const med = matches.find((m) => !ended(m)) ?? matches[0];
    if (!med) return;
    const name = med.medicine_name.trim();
    const message = ended(med)
      ? `${name} is on the patient's medicine list (course ended ${formatIstDate(med.end_date)}).`
      : `Patient is already taking ${name}.`;
    if (told.has(message)) return;
    told.add(message);
    alerts.push({ tier: "info", code: "ALREADY_TAKING", line: i, message, source: SOURCE });
  });
  return alerts;
}
