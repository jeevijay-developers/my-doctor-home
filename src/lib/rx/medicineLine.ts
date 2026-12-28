// Pure rules for one prescribed medicine line (no React, no Supabase): what kind of dose it is, how it
// reads on the slip, how many units to dispense, and whether it is complete enough to save.
import {
  GENERIC_MAX, INSTRUCTION_MAX, TAPER_MAX_STEPS, isDoseAmount, isEveryHours, isMaxPerDay, isTaperDays,
  type MedicineItem, type MedicineRoute, type MedicineUnit,
} from "@/lib/prescriptionMedicines";

export type DoseKind = "taper" | "stat" | "sos" | "every_hours" | "schedule";

/** The part of a line that decides its dose; name, strength and food do not matter here. */
export type DoseFields = Pick<MedicineItem, "morning" | "afternoon" | "evening" | "durationDays"> & Partial<MedicineItem>;

type Times = Pick<MedicineItem, "morning" | "afternoon" | "evening">;

export function doseKind(m: Partial<MedicineItem>): DoseKind {
  if (m.taper?.length) return "taper";
  if (m.stat) return "stat";
  if (m.sos) return "sos";
  if (m.every_hours !== undefined && m.every_hours !== null) return "every_hours";
  return "schedule";
}

const perDay = (t: Times): number => (t.morning || 0) + (t.afternoon || 0) + (t.evening || 0);

/** Product of the factors, or null when any of them is missing or not a positive number. */
const product = (...factors: (number | undefined)[]): number | null =>
  factors.every((f) => Number.isFinite(f) && f > 0) ? factors.reduce((a, b) => a * b, 1) : null;

// Rounded up to a whole unit, ignoring floating point noise (3 x 10 x 0.1 is 3, not 4).
const wholeUnits = (n: number | null): number | null => (n === null ? null : Math.ceil(Number(n.toFixed(6))));

/** Units to dispense for the whole course, rounded up; null when the course is unknown. Same as SQL rx_prescribed_qty. */
export function lineQuantity(m: DoseFields): number | null {
  const dose = m.dose_amount ?? 1;
  switch (doseKind(m)) {
    case "taper": {
      let total = 0;
      for (const s of m.taper) {
        const units = product(s.days, perDay(s), s.dose_amount ?? dose);
        if (units === null) return null;
        total += units;
      }
      return wholeUnits(total);
    }
    case "stat":
      return wholeUnits(product(dose));
    case "sos":
      return wholeUnits(product(m.max_per_day, m.durationDays, dose));
    case "every_hours": {
      // Doses over the whole course, not per day: every 48 hours for 4 days is 2 doses.
      const hours = product(m.durationDays, 24);
      return wholeUnits(hours && product(Math.ceil(hours / m.every_hours), dose));
    }
    default:
      return wholeUnits(product(perDay(m), m.durationDays, dose));
  }
}

const SEPARATOR = "  ·  ";

const ROUTE_TEXT: Record<MedicineRoute, string> = {
  oral: "By mouth", topical: "On the skin", eye: "In the eye", ear: "In the ear", nasal: "In the nose",
  inhalation: "Inhaled", injection: "By injection", other: "",
};

// [one, more than one]
const UNIT_TEXT: Record<Exclude<MedicineUnit, "other">, [string, string]> = {
  tablet: ["tablet", "tablets"], capsule: ["capsule", "capsules"], ml: ["ml", "ml"], drops: ["drop", "drops"],
  puffs: ["puff", "puffs"], units: ["unit", "units"], g: ["g", "g"],
};

const daysText = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;

const timesText = (t: Times): string =>
  [t.morning === 1 && "Morning", t.afternoon === 1 && "Afternoon", t.evening === 1 && "Evening/Night"].filter(Boolean).join(", ");

function amountText(amount: number | undefined, unit: MedicineUnit | undefined): string {
  if (!amount) return "";
  if (!unit || unit === "other") return `Dose ${amount}`;
  return `${amount} ${UNIT_TEXT[unit][amount > 1 ? 1 : 0]}`;
}

function timingText(m: MedicineItem): string {
  switch (doseKind(m)) {
    case "taper":
      return m.taper
        .map((s) => [amountText(s.dose_amount ?? m.dose_amount, m.unit), timesText(s), `for ${daysText(s.days)}`].filter(Boolean).join(" "))
        .join(", then ");
    case "stat":
      return "One time, now (stat)";
    case "sos":
      return `When needed (SOS)${m.max_per_day ? `, max ${m.max_per_day} dose${m.max_per_day === 1 ? "" : "s"} a day` : ""}`;
    case "every_hours":
      return m.every_hours === 1 ? "Every hour" : `Every ${m.every_hours} hours`;
    default:
      return timesText(m);
  }
}

/** Only the route ("By mouth"), for a slip whose patient schedule already says when and how much. */
export const routeText = (m: Pick<MedicineItem, "route">): string => (m.route ? ROUTE_TEXT[m.route] : "");

/**
 * How to take the medicine, in readable words for the slip. A line without v2 keys reads exactly as the slip
 * always printed it. `generic` and `instruction` are not included: they are printed on their own lines.
 */
export function doseText(m: MedicineItem): string {
  const kind = doseKind(m);
  return [
    kind !== "taper" && amountText(m.dose_amount, m.unit), // a taper names the amount in each step
    m.route && ROUTE_TEXT[m.route],
    timingText(m),
    kind !== "taper" && kind !== "stat" && m.durationDays > 0 && daysText(m.durationDays),
    m.food === "before" ? "Before Food" : "After Food",
  ].filter(Boolean).join(SEPARATOR);
}

/**
 * The first problem that stops a line being saved, or null. A number that could not be read is passed as NaN.
 * `forName` names the medicine in the message when several lines are checked together.
 */
export function validateLine(m: MedicineItem, forName = ""): string | null {
  const suffix = forName ? ` for ${forName}.` : ".";
  const has = (v: unknown) => v !== undefined && v !== null;

  if (!m.name.trim()) return "Enter a medicine name.";
  if (!m.strength.trim()) return "Enter a strength/dose.";

  const kind = doseKind(m);
  if (kind === "every_hours" && !isEveryHours(m.every_hours)) return `Enter every how many hours (1 to 72)${suffix}`;
  if (kind === "sos" && !isMaxPerDay(m.max_per_day)) return `Enter the maximum doses a day (up to 24)${suffix}`;
  if (kind === "taper") {
    if (m.taper.length > TAPER_MAX_STEPS) return `Use at most ${TAPER_MAX_STEPS} tapering steps${suffix}`;
    const ok = m.taper.every((s) => isTaperDays(s.days) && perDay(s) > 0 && (!has(s.dose_amount) || isDoseAmount(s.dose_amount)));
    if (!ok) return `Enter valid days, times and dose for every tapering step${suffix}`;
  }

  const needsDays = kind === "schedule" || kind === "every_hours";
  // Where days are optional, 0 means "not given", but an unreadable or negative number is still a mistake.
  const daysOk = Number.isFinite(m.durationDays) && (needsDays ? m.durationDays > 0 : m.durationDays >= 0);
  if (!daysOk) return `Enter a valid duration (in days)${suffix}`;

  if (has(m.dose_amount) && !isDoseAmount(m.dose_amount)) return `Enter a valid dose amount (up to 1000)${suffix}`;
  if ((m.generic ?? "").trim().length > GENERIC_MAX) return `Keep the generic name within ${GENERIC_MAX} characters${suffix}`;
  if ((m.instruction ?? "").trim().length > INSTRUCTION_MAX) return `Keep the instruction within ${INSTRUCTION_MAX} characters${suffix}`;
  return null;
}
