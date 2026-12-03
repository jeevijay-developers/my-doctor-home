// src/lib/pharmacy/catalog.ts
//
// Pure, framework-free mirrors of the SQL check constraints and RPC validation in
// supabase/migrations/20261203090000_pharmacy_01_catalog.sql. These are optimistic
// client-side checks only — the database is the source of truth; a change to the
// allowed sets or rounding rule there must be mirrored here by hand (same convention
// as src/lib/prescriptionTemplate/config.ts mirroring prescription_template_config_valid).

export const PHARMACY_FORMS = [
  "tablet",
  "capsule",
  "syrup",
  "injection",
  "ointment",
  "drops",
  "other",
] as const;
export type PharmacyForm = (typeof PHARMACY_FORMS)[number];

export const SCHEDULE_CLASSES = ["none", "h", "h1", "x", "ndps"] as const;
export type PharmacyScheduleClass = (typeof SCHEDULE_CLASSES)[number];

export const PHARMACY_UNITS = ["tablet", "ml", "strip", "unit"] as const;
export type PharmacyUnit = (typeof PHARMACY_UNITS)[number];

export const GST_SLABS = [0, 5, 12, 18, 28] as const;
export type GstSlab = (typeof GST_SLABS)[number];

export interface PharmacyItemInput {
  name: string;
  form: PharmacyForm;
  scheduleClass: PharmacyScheduleClass;
  unitOfMeasure: PharmacyUnit;
  packSize: number;
  reorderLevel: number;
  reorderQty: number;
}

/**
 * Mirrors upsert_pharmacy_item's validation. Returns an array of error codes;
 * empty array means the input is valid. Does not check for duplicate items —
 * that race-prone check only the database's unique index can answer correctly.
 */
export function validatePharmacyItemInput(input: PharmacyItemInput): string[] {
  const errors: string[] = [];
  if (input.name.trim() === "") errors.push("NAME_REQUIRED");
  if (!PHARMACY_FORMS.includes(input.form)) errors.push("FORM_INVALID");
  if (!SCHEDULE_CLASSES.includes(input.scheduleClass)) errors.push("SCHEDULE_CLASS_INVALID");
  if (!PHARMACY_UNITS.includes(input.unitOfMeasure)) errors.push("UNIT_INVALID");
  if (!(input.packSize > 0)) errors.push("PACK_SIZE_INVALID");
  if (input.reorderLevel < 0 || input.reorderQty < 0) errors.push("REORDER_INVALID");
  return errors;
}

/**
 * Mirrors compute_prorata_mrp exactly: round(packMrp / packSize * qty, 2).
 * qty greater than packSize is allowed (a sale spanning multiple packs).
 * Returns null — never throws — for any non-positive packSize or negative qty,
 * so a caller can show a clear "set a valid pack size first" message instead of
 * a crash while a form is still being filled in.
 */
export function computeProrataMrp(packMrp: number, packSize: number, qty: number): number | null {
  if (!(packSize > 0) || qty < 0 || !Number.isFinite(packMrp)) return null;
  return Math.round((packMrp / packSize) * qty * 100) / 100;
}
