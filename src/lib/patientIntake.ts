// Shared validation for the patient details collected on both the Add Appointment and
// Add Patient forms, so the two forms can never disagree.

export const GENDER_OPTIONS = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "other", label: "Other" },
] as const;

export const MAX_AGE = 120;
export const MIN_WEIGHT_KG = 0.5;
export const MAX_WEIGHT_KG = 500;

export function nameError(raw: string): string | null {
  const name = raw.trim();
  if (!name) return "Patient name is required";
  if (name.length < 2) return "Enter the patient's full name";
  if (name.length > 100) return "Name is too long (100 characters at most)";
  return null;
}

export function ageError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return "Age is required";
  if (!/^\d{1,3}$/.test(v) || Number(v) > MAX_AGE) return `Enter a valid age (0-${MAX_AGE})`;
  return null;
}

export function genderError(raw: string): string | null {
  return GENDER_OPTIONS.some((g) => g.value === raw) ? null : "Select the patient's gender";
}

// Weight is optional; when given it must be a plain number with at most one decimal place.
export function weightError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (!/^\d{1,3}(\.\d)?$/.test(v)) return "Enter the weight in kg, e.g. 62 or 62.5";
  const n = Number(v);
  if (n < MIN_WEIGHT_KG || n > MAX_WEIGHT_KG) return `Weight must be between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg`;
  return null;
}

export function parseWeight(raw: string): number | null {
  const v = raw.trim();
  return v === "" ? null : Math.round(Number(v) * 10) / 10;
}

// Email is optional; checked loosely (a typo catcher, not an RFC parser).
export function emailError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : "Enter a valid email address";
}

export type VitalsErrors = { age?: string; gender?: string; weight?: string };

export function vitalsErrors(v: { age: string; gender: string; weight: string }): VitalsErrors {
  const out: VitalsErrors = {};
  const age = ageError(v.age);
  const gender = genderError(v.gender);
  const weight = weightError(v.weight);
  if (age) out.age = age;
  if (gender) out.gender = gender;
  if (weight) out.weight = weight;
  return out;
}

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const MAX_ADDRESS_LENGTH = 200;
export const MAX_LIST_ITEMS = 10;
export const MAX_LIST_ITEM_LENGTH = 100;

export function addressError(raw: string): string | null {
  return raw.trim().length > MAX_ADDRESS_LENGTH ? `Address is too long (${MAX_ADDRESS_LENGTH} characters at most)` : null;
}

export function emergencyNameError(raw: string): string | null {
  return raw.trim().length > 100 ? "Name is too long (100 characters at most)" : null;
}

// "Penicillin, Peanuts" -> ["Penicillin", "Peanuts"]; commas, semicolons and new lines separate items.
export function parseListItems(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]/)) {
    const item = part.trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

// Used for the optional allergies and existing-conditions boxes.
export function listItemsError(raw: string, label: string): string | null {
  const items = parseListItems(raw);
  if (items.length > MAX_LIST_ITEMS) return `List at most ${MAX_LIST_ITEMS} ${label}; add the rest from the patient's record`;
  if (items.some((i) => i.length > MAX_LIST_ITEM_LENGTH)) return `Each of the ${label} must be ${MAX_LIST_ITEM_LENGTH} characters or fewer`;
  return null;
}
