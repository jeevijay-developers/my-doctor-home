// Prescribing shortcuts: favourite medicine lines (rx_favorites) and named sets (rx_sets).
// The wrappers are cast because the generated types lag the new tables; the pure helpers hold the rules.
import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { parseMedicineItems, type MedicineItem } from "@/lib/prescriptionMedicines";
import {
  fromMedicineItems, toMedicineItems, type MedicineFormItem,
} from "@/components/admin/prescriptions/rxShared";

export const SET_MAX_MEDICINES = 20;
export const SET_MAX_TAGS = 10;
/** The database limits (rx_set_payload_valid, rx_favorites_label_len). */
export const SET_ADVICE_MAX = 1000;
export const FAVORITE_LABEL_MAX = 80;

export type SetPayload = {
  medicines: MedicineItem[];
  advice?: string;
  diet_advice?: string;
  lifestyle_advice?: string;
  follow_up_days?: number;
};

export type RxFavorite = {
  id: string;
  /** null = the whole clinic. */
  practitioner_id: string | null;
  label: string;
  line: MedicineItem;
  use_count: number;
};

export type RxSet = {
  id: string;
  practitioner_id: string | null;
  name: string;
  diagnosis_tags: string[];
  payload: SetPayload;
  use_count: number;
};

/** The advice and follow-up fields of the form a set reads and fills. */
export type SetFormFields = {
  advice: string;
  diet_advice: string;
  lifestyle_advice: string;
  follow_up_date: string;
};

type Db = {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
};
const db = () => supabase as unknown as Db;

const ADVICE_KEYS = ["advice", "diet_advice", "lifestyle_advice"] as const;

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function parseFavoriteRow(r: Record<string, unknown>): RxFavorite | null {
  const line = parseMedicineItems([r.line])[0];
  if (typeof r.id !== "string" || !line?.name.trim()) return null;
  return {
    id: r.id,
    practitioner_id: typeof r.practitioner_id === "string" ? r.practitioner_id : null,
    label: str(r.label) || line.name,
    line,
    use_count: num(r.use_count),
  };
}

export function parseSetRow(r: Record<string, unknown>): RxSet | null {
  if (typeof r.id !== "string") return null;
  const p = (typeof r.payload === "object" && r.payload !== null ? r.payload : {}) as Record<string, unknown>;
  const payload: SetPayload = { medicines: parseMedicineItems(p.medicines) };
  for (const k of ADVICE_KEYS) if (typeof p[k] === "string" && (p[k] as string).trim()) payload[k] = p[k] as string;
  if (typeof p.follow_up_days === "number" && p.follow_up_days >= 1) payload.follow_up_days = p.follow_up_days;
  return {
    id: r.id,
    practitioner_id: typeof r.practitioner_id === "string" ? r.practitioner_id : null,
    name: str(r.name),
    diagnosis_tags: Array.isArray(r.diagnosis_tags) ? r.diagnosis_tags.filter((t): t is string => typeof t === "string") : [],
    payload,
    use_count: num(r.use_count),
  };
}

// ---------------------------------------------------------------------------
// Wrappers. A failed list is "nothing saved yet"; writes resolve to an error message or null.
// ---------------------------------------------------------------------------
export async function listFavorites(clinicId: string): Promise<RxFavorite[]> {
  const { data, error } = await db().from("rx_favorites").select("*").eq("doctor_id", clinicId).order("created_at");
  if (error || !Array.isArray(data)) {
    if (error) console.warn("Could not load favourites:", error.message ?? error);
    return [];
  }
  return data.map(parseFavoriteRow).filter((f: RxFavorite | null): f is RxFavorite => f !== null);
}

export async function listSets(clinicId: string): Promise<RxSet[]> {
  const { data, error } = await db().from("rx_sets").select("*").eq("doctor_id", clinicId).order("created_at");
  if (error || !Array.isArray(data)) {
    if (error) console.warn("Could not load prescription sets:", error.message ?? error);
    return [];
  }
  return data.map(parseSetRow).filter((s: RxSet | null): s is RxSet => s !== null);
}

const friendly = (message: string | undefined, fallback: string) => {
  if (message?.includes("FAVORITE_LIMIT")) return "You can keep at most 200 favourites here. Delete one first.";
  if (message?.includes("SET_LIMIT")) return "You can keep at most 100 sets. Delete one first.";
  return fallback;
};

/** `line` must already be a clean medicine item (see toMedicineItems). practitionerId null = the whole clinic. */
export async function saveFavorite(
  clinicId: string, line: MedicineItem, label: string, practitionerId: string | null,
): Promise<string | null> {
  // The label is only a button caption, so a long product name is cut here; the full name stays in `line`.
  const caption = (label.trim() || line.name).slice(0, FAVORITE_LABEL_MAX).trim();
  const { error } = await db().from("rx_favorites").insert({
    doctor_id: clinicId, practitioner_id: practitionerId ?? null, label: caption, line,
  });
  return error ? friendly(error.message, "Could not save the favourite.") : null;
}

export async function deleteFavorite(id: string): Promise<string | null> {
  const { error } = await db().from("rx_favorites").delete().eq("id", id);
  return error ? "Could not delete the favourite." : null;
}

export async function saveSet(
  clinicId: string,
  input: { name: string; tags: string[]; payload: SetPayload; practitionerId: string | null },
): Promise<string | null> {
  const { error } = await db().from("rx_sets").insert({
    doctor_id: clinicId,
    practitioner_id: input.practitionerId ?? null,
    name: input.name.trim(),
    diagnosis_tags: input.tags,
    payload: input.payload,
  });
  return error ? friendly(error.message, "Could not save the set.") : null;
}

export async function deleteSet(id: string): Promise<string | null> {
  const { error } = await db().from("rx_sets").delete().eq("id", id);
  return error ? "Could not delete the set." : null;
}

/** Counts a use; never throws and never blocks the prescription. */
export async function bumpUse(kind: "favorite" | "set", id: string): Promise<void> {
  try {
    await db().rpc(kind === "favorite" ? "bump_rx_favorite_use" : "bump_rx_set_use", { _id: id });
  } catch {
    /* a missed count is harmless */
  }
}

// ---------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------
/** "Fever, viral fever" -> ["fever", "viral fever"]: trimmed, lower case, 2 to 60 characters, at most 10. */
export function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    const t = part.trim().replace(/\s+/g, " ").toLowerCase();
    if (t.length >= 2 && t.length <= 60 && !out.includes(t)) out.push(t);
  }
  return out.slice(0, SET_MAX_TAGS);
}

const nameKey = (m: { name: string; strength: string }) => `${m.name} ${m.strength}`.trim().replace(/\s+/g, " ").toLowerCase();

/** A row nobody filled in (the editor keeps one open) is not a medicine on the slip. */
const isBlank = (m: MedicineFormItem) => toMedicineItems([m]).length === 0;

/** A saved line as an editable row: collapsed rows are for finished lines, so it starts open (saved false). */
export const lineToFormItem = (line: MedicineItem): MedicineFormItem => ({ ...fromMedicineItems([line])[0], saved: false });

function appendLines(current: MedicineFormItem[], lines: MedicineItem[]) {
  const kept = current.filter((m) => !isBlank(m));
  const ids = new Set(kept.map((m) => m.drug_id.trim().toLowerCase()).filter(Boolean));
  const names = new Set(kept.map(nameKey));
  const added: MedicineFormItem[] = [];
  let skipped = 0;
  for (const line of lines) {
    const id = (line.drug_id ?? "").trim().toLowerCase();
    const key = nameKey(line);
    if ((id && ids.has(id)) || names.has(key)) { skipped++; continue; }
    if (id) ids.add(id);
    names.add(key);
    added.push(lineToFormItem(line));
  }
  // Nothing new: leave the list exactly as it is (the blank row stays for typing).
  return { medicines: added.length === 0 ? current : [...kept, ...added], added: added.length, skipped };
}

/** One favourite onto the slip. A medicine already there (same drug id, or same name and strength) is not added twice. */
export function addFavoriteToForm(line: MedicineItem, current: MedicineFormItem[]) {
  return appendLines(current, [line]);
}

export type ApplySetResult = {
  medicines: MedicineFormItem[];
  /** Only the fields that were empty; apply as a patch to the form. */
  fields: Partial<SetFormFields>;
  added: number;
  skipped: number;
};

/**
 * A set onto the slip: its medicines are appended (never twice), and advice, diet, lifestyle and the
 * follow-up date are filled ONLY where the form is still empty, so nothing the doctor typed is replaced.
 * `current.date` (yyyy-MM-dd) is the base of the follow-up.
 */
export function applySetToForm(
  set: Pick<RxSet, "payload">,
  current: { medicines: MedicineFormItem[]; date: string } & SetFormFields,
): ApplySetResult {
  const { medicines, added, skipped } = appendLines(current.medicines, set.payload.medicines);
  const fields: Partial<SetFormFields> = {};
  for (const k of ADVICE_KEYS) {
    const v = set.payload[k]?.trim();
    if (v && !current[k].trim()) fields[k] = v;
  }
  const days = set.payload.follow_up_days;
  if (days && !current.follow_up_date.trim()) {
    const base = parseISO(current.date);
    if (!Number.isNaN(base.getTime())) fields.follow_up_date = format(addDays(base, days), "yyyy-MM-dd");
  }
  return { medicines, fields, added, skipped };
}

const ADVICE_LABELS: Record<(typeof ADVICE_KEYS)[number], string> = {
  advice: "Advice", diet_advice: "Diet advice", lifestyle_advice: "Lifestyle advice",
};

/** Why this payload cannot be kept as a set (the database would refuse it), or null. Nothing is cut silently. */
export function setPayloadProblem(payload: SetPayload): string | null {
  for (const k of ADVICE_KEYS) {
    const v = payload[k];
    if (v && v.length > SET_ADVICE_MAX) return `${ADVICE_LABELS[k]} is too long for a set (at most ${SET_ADVICE_MAX} characters).`;
  }
  return null;
}

/** True when this favourite list already holds the same line. */
export const hasFavoriteLine = (favorites: RxFavorite[], line: MedicineItem) =>
  favorites.some((f) => JSON.stringify(f.line) === JSON.stringify(line));

/** The current slip as a set payload: touched medicines only, advice only when typed, follow-up as a day count. */
export function buildSetPayload(medicines: MedicineFormItem[], form: SetFormFields & { date: string }): SetPayload {
  const payload: SetPayload = { medicines: toMedicineItems(medicines) };
  for (const k of ADVICE_KEYS) if (form[k].trim()) payload[k] = form[k].trim();
  if (form.follow_up_date.trim()) {
    const days = differenceInCalendarDays(parseISO(form.follow_up_date), parseISO(form.date));
    if (Number.isInteger(days) && days >= 1 && days <= 365) payload.follow_up_days = days;
  }
  return payload;
}
