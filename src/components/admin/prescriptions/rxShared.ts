import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { adviceEnabled, blockEnabled } from "@/lib/prescriptionTemplate/config";
import { ADVICE_COLUMNS, ADVICE_KEYS } from "@/lib/prescriptionTemplate/types";
import type { TemplateConfig } from "@/lib/prescriptionTemplate/types";

// Select value for "no custom template" (Radix Select items cannot have an empty value).
export const STANDARD_TEMPLATE = "__standard";

export const sanitizeSearchTerm = (term: string) => term.replace(/[,()%_]/g, " ").trim();

export type Prescription = {
  id: string; doctor_id: string; patient_id: string | null; patient_name: string;
  diagnosis: string | null; medications: string | null; notes: string | null;
  date: string; created_at: string; patient_age: number | null; patient_weight: number | null;
  visit_id: string | null; medicines: unknown;
  advice: string | null; diet_advice: string | null; lifestyle_advice: string | null;
  follow_up_date: string | null; follow_up_instructions: string | null;
  practitioner_id?: string | null;
  // Template fields (null/absent on prescriptions written before templates existed).
  extra?: unknown; template_id?: string | null; template_snapshot?: unknown;
};

// List rows skip the heavy template JSON (`extra`, `template_snapshot`); those are loaded when a
// prescription is opened, downloaded or shared (see fetchRxDetail).
export const RX_LIST_COLUMNS =
  "id, doctor_id, patient_id, patient_name, diagnosis, medications, notes, date, created_at, patient_age, patient_weight, visit_id, medicines, advice, diet_advice, lifestyle_advice, follow_up_date, follow_up_instructions, practitioner_id, template_id";

export const hasRxDetail = (rx: Prescription) => "template_snapshot" in rx;

export const fetchRxDetail = async (id: string): Promise<{ extra: unknown; template_snapshot: unknown } | null> => {
  const { data, error } = await supabase.from("prescriptions").select("extra, template_snapshot").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return { extra: data.extra, template_snapshot: data.template_snapshot };
};

export const emptyForm = {
  patient_name: "", patient_id: "", diagnosis: "",
  date: format(new Date(), "yyyy-MM-dd"), patient_age: "", patient_weight: "",
  advice: "", diet_advice: "", lifestyle_advice: "", follow_up_date: "", follow_up_instructions: "",
};

// The columns a template's sections write besides patient/date/age/weight, for a prescription
// being saved. Sections the template has switched off write nothing. On insert an empty value is
// left out entirely (so a clinic without templates sends exactly what it always did); on update
// it is sent as null so the doctor can clear it.
export const templateColumns = (
  config: TemplateConfig,
  f: typeof emptyForm,
  mode: "insert" | "update",
  // The saved row being edited: on update a column is only sent when the doctor changed it, so
  // an edit never overwrites advice or follow-up written elsewhere in the meantime.
  prev?: Record<string, unknown>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  const put = (key: string, value: string) => {
    if (mode === "update") {
      const before = typeof prev?.[key] === "string" ? (prev[key] as string) : "";
      if (value === before) return;
    }
    const v = value.trim();
    if (v) out[key] = v;
    else if (mode === "update") out[key] = null;
  };
  // Only the kinds of advice the template offers are written.
  for (const k of ADVICE_KEYS) {
    if (adviceEnabled(config, k)) put(ADVICE_COLUMNS[k], f[ADVICE_COLUMNS[k]]);
  }
  if (blockEnabled(config, "follow_up")) {
    put("follow_up_date", f.follow_up_date);
    put("follow_up_instructions", f.follow_up_instructions);
  }
  return out;
};

// Local, form-friendly mirror of MedicineItem — morning/afternoon/evening as
// booleans (checkboxes) and durationDays as a raw input string, converted
// to the stored 0/1 + number shape only at save time via toMedicineItems().
// `saved` is pure UI state (never persisted): false shows the full editable
// card, true collapses it to a one-line "1. Name" summary.
export type MedicineFormItem = {
  name: string; strength: string;
  morning: boolean; afternoon: boolean; evening: boolean;
  durationDays: string; food: "before" | "after";
  saved: boolean;
};

export const emptyMedicineFormItem = (): MedicineFormItem => ({
  name: "", strength: "", morning: false, afternoon: false, evening: false, durationDays: "", food: "after", saved: false,
});

// Existing medicines (opening an already-saved prescription for edit) start
// collapsed — they're already complete, so show the compact summary first.
export const fromMedicineItems = (items: MedicineItem[]): MedicineFormItem[] =>
  items.map((m) => ({
    name: m.name, strength: m.strength,
    morning: m.morning === 1, afternoon: m.afternoon === 1, evening: m.evening === 1,
    durationDays: m.durationDays ? String(m.durationDays) : "",
    food: m.food,
    saved: true,
  }));

// Fully-empty rows (e.g. left over from clicking "+ Add Medicine" without
// filling it in) are silently dropped rather than saved or rejected.
export const toMedicineItems = (items: MedicineFormItem[]): MedicineItem[] =>
  items
    .filter((m) => m.name.trim() || m.strength.trim() || m.durationDays.trim() || m.morning || m.afternoon || m.evening)
    .map((m) => ({
      name: m.name.trim(),
      strength: m.strength.trim(),
      morning: m.morning ? 1 : 0,
      afternoon: m.afternoon ? 1 : 0,
      evening: m.evening ? 1 : 0,
      durationDays: Number(m.durationDays) || 0,
      food: m.food,
    }));

// A row counts as "touched" if any field has content — only touched rows are
// validated; a row nobody filled in is simply dropped by toMedicineItems().
export const validateMedicines = (items: MedicineFormItem[]): string | null => {
  for (const m of items) {
    const touched = m.name.trim() || m.strength.trim() || m.durationDays.trim() || m.morning || m.afternoon || m.evening;
    if (!touched) continue;
    if (!m.name.trim()) return "Enter a medicine name for each medicine.";
    if (!m.strength.trim()) return "Enter a strength/dose for each medicine.";
    const days = Number(m.durationDays);
    if (!m.durationDays.trim() || !Number.isFinite(days) || days <= 0) {
      return `Enter a valid duration (in days) for ${m.name.trim() || "each medicine"}.`;
    }
  }
  return null;
};

// Used by each medicine card's own "Save Medicine" button — validates just
// that one row before collapsing it to the summary line.
export const validateSingleMedicine = (m: MedicineFormItem): string | null => {
  if (!m.name.trim()) return "Enter a medicine name.";
  if (!m.strength.trim()) return "Enter a strength/dose.";
  const days = Number(m.durationDays);
  if (!m.durationDays.trim() || !Number.isFinite(days) || days <= 0) return "Enter a valid duration (in days).";
  return null;
};

export type RxForm = typeof emptyForm;

export const drName = (name: string) => `Dr. ${name.trim().replace(/^dr\.?\s+/i, "")}`;
