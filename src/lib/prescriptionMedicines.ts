// Shared shape for a single structured medicine line item on a prescription.
// Used by both the prescription form (PrescriptionsPage.tsx) and the
// printable slip (PrescriptionSlip.tsx) so the shape is defined once.
//
// morning/afternoon/evening are stored as 0/1 (0 = not taken, 1 = taken at
// that time of day) — the standard Indian Rx "1-0-1" dosage notation.
//
// Everything after `food` is optional (line v2) and present only when it carries data, so rows
// written before these keys existed stay exactly as they are.
export const MEDICINE_ROUTES = ["oral", "topical", "eye", "ear", "nasal", "inhalation", "injection", "other"] as const;
export type MedicineRoute = (typeof MEDICINE_ROUTES)[number];
export const MEDICINE_UNITS = ["tablet", "capsule", "ml", "drops", "puffs", "units", "g", "other"] as const;
export type MedicineUnit = (typeof MEDICINE_UNITS)[number];

export type TaperStep = {
  days: number;
  morning: 0 | 1;
  afternoon: 0 | 1;
  evening: 0 | 1;
  dose_amount?: number;
};

export type MedicineItem = {
  name: string;
  strength: string;
  morning: 0 | 1;
  afternoon: 0 | 1;
  evening: 0 | 1;
  durationDays: number;
  food: "before" | "after";
  drug_id?: string;
  generic?: string;
  route?: MedicineRoute;
  unit?: MedicineUnit;
  dose_amount?: number; // units per dose
  every_hours?: number;
  sos?: true;
  max_per_day?: number; // doses a day, only with sos
  stat?: true;
  instruction?: string;
  taper?: TaperStep[];
};

export const GENERIC_MAX = 160;
export const INSTRUCTION_MAX = 200;
export const TAPER_MAX_STEPS = 6;

const inRange = (v: unknown, max: number): v is number => typeof v === "number" && v > 0 && v <= max;
export const isDoseAmount = (v: unknown): v is number => inRange(v, 1000);
export const isMaxPerDay = (v: unknown): v is number => inRange(v, 24);
export const isEveryHours = (v: unknown): v is number => inRange(v, 72) && Number.isInteger(v);
export const isTaperDays = (v: unknown): v is number => inRange(v, 365) && Number.isInteger(v);

export const emptyMedicineItem = (): MedicineItem => ({
  name: "", strength: "", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after",
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const cleanText = (v: unknown, max: number): string => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length <= max ? s : "";
};

// All or nothing: dropping just the bad step would silently change the course.
const parseTaper = (value: unknown): TaperStep[] | null => {
  if (!Array.isArray(value) || value.length === 0 || value.length > TAPER_MAX_STEPS) return null;
  const bit = (v: unknown): v is 0 | 1 => v === 0 || v === 1;
  const steps: TaperStep[] = [];
  for (const s of value) {
    if (typeof s !== "object" || s === null) return null;
    const { days, morning, afternoon, evening, dose_amount } = s as Record<string, unknown>;
    if (!isTaperDays(days) || !bit(morning) || !bit(afternoon) || !bit(evening)) return null;
    const hasDose = dose_amount !== undefined && dose_amount !== null;
    if (hasDose && !isDoseAmount(dose_amount)) return null;
    steps.push({ days, morning, afternoon, evening, ...(hasDose ? { dose_amount: dose_amount as number } : {}) });
  }
  return steps;
};

// The optional v2 keys of a row: only the valid ones, and no key at all for the rest.
export const parseMedicineExtras = (v: Record<string, unknown>): Partial<MedicineItem> => {
  const out: Partial<MedicineItem> = {};
  if (typeof v.drug_id === "string" && UUID.test(v.drug_id)) out.drug_id = v.drug_id;
  const generic = cleanText(v.generic, GENERIC_MAX);
  if (generic) out.generic = generic;
  const route = MEDICINE_ROUTES.find((r) => r === v.route);
  if (route) out.route = route;
  const unit = MEDICINE_UNITS.find((u) => u === v.unit);
  if (unit) out.unit = unit;
  if (isDoseAmount(v.dose_amount)) out.dose_amount = v.dose_amount;
  if (isEveryHours(v.every_hours)) out.every_hours = v.every_hours;
  if (v.sos === true) {
    out.sos = true;
    if (isMaxPerDay(v.max_per_day)) out.max_per_day = v.max_per_day;
  }
  if (v.stat === true) out.stat = true;
  const instruction = cleanText(v.instruction, INSTRUCTION_MAX);
  if (instruction) out.instruction = instruction;
  const taper = parseTaper(v.taper);
  if (taper) out.taper = taper;
  return out;
};

// prescriptions.medicines is stored as Json; narrow it to MedicineItem[] for
// display, tolerating older/malformed rows by dropping anything without a name.
export const parseMedicineItems = (value: unknown): MedicineItem[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    .map((v) => ({
      name: typeof v.name === "string" ? v.name : "",
      strength: typeof v.strength === "string" ? v.strength : "",
      morning: v.morning === 1 ? 1 : 0,
      afternoon: v.afternoon === 1 ? 1 : 0,
      evening: v.evening === 1 ? 1 : 0,
      durationDays: typeof v.durationDays === "number" && v.durationDays > 0 ? v.durationDays : 0,
      food: v.food === "before" ? "before" : "after",
      ...parseMedicineExtras(v),
    } satisfies MedicineItem))
    .filter((m) => m.name.trim() !== "");
};
