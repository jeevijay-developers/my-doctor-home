import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { parseMedicineExtras, type MedicineItem, type MedicineRoute, type MedicineUnit } from "@/lib/prescriptionMedicines";
import { adviceEnabled, blockEnabled, showsDiagnosis } from "@/lib/prescriptionTemplate/config";
import { cleanExtra } from "@/lib/prescriptionTemplate/extra";
import { ADVICE_COLUMNS, ADVICE_KEYS } from "@/lib/prescriptionTemplate/types";
import type { TemplateConfig } from "@/lib/prescriptionTemplate/types";
import { validateLine } from "@/lib/rx/medicineLine";
import { parseWeight } from "@/lib/patientIntake";

// Select value for "no custom template" (Radix Select items cannot have an empty value).
export const STANDARD_TEMPLATE = "__standard";

export const sanitizeSearchTerm = (term: string) => term.replace(/[,()%_]/g, " ").trim();

export const CONSULT_MODES = ["in_person", "video", "audio", "chat"] as const;
export type ConsultMode = (typeof CONSULT_MODES)[number];
export const CONSULT_MODE_LABELS: Record<ConsultMode, string> = {
  in_person: "In person", video: "Video", audio: "Audio", chat: "Chat",
};

export type Prescription = {
  id: string; doctor_id: string; patient_id: string | null; patient_name: string;
  diagnosis: string | null; medications: string | null; notes: string | null;
  date: string; created_at: string; patient_age: number | null; patient_weight: number | null;
  visit_id: string | null; medicines: unknown;
  advice: string | null; diet_advice: string | null; lifestyle_advice: string | null;
  follow_up_date: string | null; follow_up_instructions: string | null;
  practitioner_id?: string | null;
  // E-prescribing links (only present when smart prescribing wrote them).
  appointment_id?: string | null; consult_mode?: ConsultMode | null;
  // Template fields (null/absent on prescriptions written before templates existed).
  extra?: unknown; template_id?: string | null; template_snapshot?: unknown;
  // Smart prescribing: set once it left the clinic; version goes up with every amendment. Loaded with the detail.
  issued_at?: string | null; version?: number; verify_code?: string | null;
};

// List rows skip the heavy template JSON (`extra`, `template_snapshot`); those are loaded when a
// prescription is opened, downloaded or shared (see fetchRxDetail).
export const RX_LIST_COLUMNS =
  "id, doctor_id, patient_id, patient_name, diagnosis, medications, notes, date, created_at, patient_age, patient_weight, visit_id, medicines, advice, diet_advice, lifestyle_advice, follow_up_date, follow_up_instructions, practitioner_id, template_id";

export const hasRxDetail = (rx: Prescription) => "template_snapshot" in rx;

export const fetchRxDetail = async (id: string): Promise<Pick<Prescription, "extra" | "template_snapshot" | "verify_code"> | null> => {
  // types.ts lags verify_code, so the select is cast; 42703 = the database does not have it yet.
  const read = async (columns: string) => {
    const { data, error } = await supabase.from("prescriptions").select(columns).eq("id", id).maybeSingle();
    return { row: data as unknown as Pick<Prescription, "extra" | "template_snapshot" | "verify_code"> | null, error };
  };
  let { row, error } = await read("extra, template_snapshot, verify_code");
  if (error?.code === "42703") ({ row, error } = await read("extra, template_snapshot"));
  if (error || !row) return null;
  return { extra: row.extra, template_snapshot: row.template_snapshot, verify_code: row.verify_code ?? null };
};

const DETAIL_COLUMNS = `${RX_LIST_COLUMNS}, extra, template_snapshot`;

const readDetail = async (id: string, columns: string) => {
  const { data, error } = await supabase.from("prescriptions").select(columns).eq("id", id).maybeSingle();
  // types.ts lags issued_at and version, so the row is cast.
  return { row: data as unknown as Prescription | null, error };
};

/**
 * Smart prescribing: the whole prescription as it is now. The clinical content is read together with the version, because a
 * list row can be older than the version it would be shown next to.
 */
export const fetchCurrentRx = async (id: string): Promise<Prescription | null> => {
  let { row, error } = await readDetail(id, `${DETAIL_COLUMNS}, issued_at, version, verify_code`);
  // 42703: the database does not have the issue (or verify_code) columns yet.
  if (error?.code === "42703") ({ row, error } = await readDetail(id, `${DETAIL_COLUMNS}, issued_at, version`));
  if (error?.code === "42703") ({ row, error } = await readDetail(id, DETAIL_COLUMNS));
  if (error || !row) return null;
  return { ...row, extra: row.extra, template_snapshot: row.template_snapshot };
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
// The v2 fields follow the same idea: "" / false / [] means "not set" and is never written.
export type TaperFormStep = { days: string; morning: boolean; afternoon: boolean; evening: boolean; dose_amount: string };

export type MedicineFormItem = {
  name: string; strength: string;
  morning: boolean; afternoon: boolean; evening: boolean;
  durationDays: string; food: "before" | "after";
  drug_id: string; generic: string;
  route: MedicineRoute | ""; unit: MedicineUnit | "";
  dose_amount: string; every_hours: string;
  sos: boolean; max_per_day: string; stat: boolean;
  instruction: string; taper: TaperFormStep[];
  saved: boolean;
};

export const emptyMedicineFormItem = (): MedicineFormItem => ({
  name: "", strength: "", morning: false, afternoon: false, evening: false, durationDays: "", food: "after",
  drug_id: "", generic: "", route: "", unit: "", dose_amount: "", every_hours: "", sos: false, max_per_day: "", stat: false,
  instruction: "", taper: [], saved: false,
});

const numberText = (n: number | undefined) => (n ? String(n) : "");

// Existing medicines (opening an already-saved prescription for edit) start
// collapsed — they're already complete, so show the compact summary first.
export const fromMedicineItems = (items: MedicineItem[]): MedicineFormItem[] =>
  items.map((m) => ({
    name: m.name, strength: m.strength,
    morning: m.morning === 1, afternoon: m.afternoon === 1, evening: m.evening === 1,
    durationDays: m.durationDays ? String(m.durationDays) : "",
    food: m.food,
    drug_id: m.drug_id ?? "", generic: m.generic ?? "", route: m.route ?? "", unit: m.unit ?? "",
    dose_amount: numberText(m.dose_amount), every_hours: numberText(m.every_hours),
    sos: m.sos === true, max_per_day: numberText(m.max_per_day), stat: m.stat === true,
    instruction: m.instruction ?? "",
    taper: (m.taper ?? []).map((s) => ({
      days: String(s.days), morning: s.morning === 1, afternoon: s.afternoon === 1, evening: s.evening === 1,
      dose_amount: numberText(s.dose_amount),
    })),
    saved: true,
  }));

// A row counts as "touched" if any field has content.
const isTouched = (m: MedicineFormItem): boolean =>
  !!(m.name.trim() || m.strength.trim() || m.durationDays.trim() || m.morning || m.afternoon || m.evening ||
    m.drug_id || m.generic.trim() || m.dose_amount.trim() || m.every_hours.trim() || m.sos || m.stat || m.instruction.trim() || m.taper.length);

// "" is "not given"; text that is not a number becomes NaN, which validateLine reports.
const typedNumber = (v: string): number | undefined => (v.trim() ? Number(v) : undefined);

const bit = (on: boolean): 0 | 1 => (on ? 1 : 0);

// The row as typed, numbers read but nothing checked or dropped yet.
const toLine = (m: MedicineFormItem): MedicineItem => ({
  name: m.name.trim(),
  strength: m.strength.trim(),
  morning: bit(m.morning),
  afternoon: bit(m.afternoon),
  evening: bit(m.evening),
  durationDays: typedNumber(m.durationDays) ?? 0,
  food: m.food,
  drug_id: m.drug_id,
  generic: m.generic,
  route: m.route || undefined,
  unit: m.unit || undefined,
  dose_amount: typedNumber(m.dose_amount),
  every_hours: typedNumber(m.every_hours),
  sos: m.sos || undefined,
  max_per_day: typedNumber(m.max_per_day),
  stat: m.stat || undefined,
  instruction: m.instruction,
  taper: m.taper.map((s) => ({
    days: typedNumber(s.days) ?? 0, morning: bit(s.morning), afternoon: bit(s.afternoon), evening: bit(s.evening),
    dose_amount: typedNumber(s.dose_amount),
  })),
});

// Fully-empty rows (e.g. left over from clicking "+ Add Medicine" without
// filling it in) are silently dropped rather than saved or rejected.
export const toMedicineItems = (items: MedicineFormItem[]): MedicineItem[] =>
  items.filter(isTouched).map((item) => {
    const m = toLine(item);
    return {
      name: m.name, strength: m.strength,
      morning: m.morning, afternoon: m.afternoon, evening: m.evening,
      durationDays: m.durationDays || 0,
      food: m.food,
      ...parseMedicineExtras(m),
    };
  });

// Only touched rows are validated; a row nobody filled in is simply dropped by toMedicineItems().
export const validateMedicines = (items: MedicineFormItem[]): string | null => {
  for (const m of items) {
    if (!isTouched(m)) continue;
    if (!m.name.trim()) return "Enter a medicine name for each medicine.";
    if (!m.strength.trim()) return "Enter a strength/dose for each medicine.";
    const error = validateLine(toLine(m), m.name.trim());
    if (error) return error;
  }
  return null;
};

// Used by each medicine card's own "Save Medicine" button — validates just
// that one row before collapsing it to the summary line.
export const validateSingleMedicine = (m: MedicineFormItem): string | null => validateLine(toLine(m));

export type RxForm = typeof emptyForm;

/** Everything the edit form holds, as it was opened or as it is now. */
export type RxEdit = { form: RxForm; medicines: MedicineFormItem[]; extra: Record<string, unknown> };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const CONTENT_KEYS = [
  "patient_id", "patient_name", "practitioner_id", "date", "patient_age", "patient_weight", "diagnosis", "medicines",
  "advice", "diet_advice", "lifestyle_advice", "follow_up_date", "follow_up_instructions", "extra",
] as const satisfies readonly (keyof Prescription)[];

/**
 * Why an amendment that started from `base` must not be saved, or null when `base` is still the current
 * state. The content is compared too: an edit made before the prescription was issued keeps version 1.
 */
export const amendBlocker = async (base: Prescription): Promise<string | null> => {
  const now = await fetchCurrentRx(base.id);
  if (!now) return "Could not check for newer changes. Please try again.";
  const current = (now.version ?? 1) === (base.version ?? 1) && CONTENT_KEYS.every((k) => same(now[k] ?? null, base[k] ?? null));
  return current ? null : "This prescription was changed on another device. Close it and open it again to see the current version.";
};

/**
 * The change to an issued prescription: only the fields that differ, and only keys amend_prescription
 * accepts. As in a normal edit, a section the layout has switched off is left as it was.
 */
export const amendPatch = (config: TemplateConfig, before: RxEdit, after: RxEdit): Record<string, unknown> => {
  const patch: Record<string, unknown> = {};
  const put = (key: string, was: unknown, now: unknown) => { if (!same(was, now)) patch[key] = now; };
  const age = (f: RxForm) => (f.patient_age ? Number(f.patient_age) : null);
  if (blockEnabled(config, "medicines")) put("medicines", toMedicineItems(before.medicines), toMedicineItems(after.medicines));
  if (showsDiagnosis(config)) put("diagnosis", before.form.diagnosis || null, after.form.diagnosis || null);
  put("patient_age", age(before.form), age(after.form));
  put("patient_weight", parseWeight(before.form.patient_weight), parseWeight(after.form.patient_weight));
  put("extra", cleanExtra(config, before.extra), cleanExtra(config, after.extra));
  return { ...patch, ...templateColumns(config, after.form, "update", before.form) };
};

export const drName = (name: string) => `Dr. ${name.trim().replace(/^dr\.?\s+/i, "")}`;
