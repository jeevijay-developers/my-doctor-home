// A patient's earlier prescriptions: the list behind "Previous prescriptions" and the diff shown after repeating one.
// The query is cast because the generated types lag; the pure helpers hold the rules.
import { supabase } from "@/integrations/supabase/client";
import { parseMedicineItems, type MedicineItem } from "@/lib/prescriptionMedicines";
import { doseText } from "@/lib/rx/medicineLine";

export type PreviousRx = {
  id: string;
  /** yyyy-MM-dd */
  date: string;
  diagnosis: string;
  medicines: MedicineItem[];
  /** Older prescriptions keep their medicines as free text here; shown read-only, never copied. */
  medications: string;
  advice: string;
  diet_advice: string;
  lifestyle_advice: string;
  practitioner_id: string | null;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function parsePreviousRow(r: Record<string, unknown>): PreviousRx | null {
  if (typeof r.id !== "string") return null;
  return {
    id: r.id,
    date: str(r.date),
    diagnosis: str(r.diagnosis),
    medicines: parseMedicineItems(r.medicines),
    medications: str(r.medications).trim(),
    advice: str(r.advice),
    diet_advice: str(r.diet_advice),
    lifestyle_advice: str(r.lifestyle_advice),
    practitioner_id: typeof r.practitioner_id === "string" ? r.practitioner_id : null,
  };
}

type Db = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * The patient's last `limit` prescriptions, newest first (nothing is excluded, so a colleague's recent slip is
 * never left out). With a doctor given, those same rows are reordered so that doctor's come first (each group
 * still newest first). A failed read is "nothing earlier".
 */
export async function fetchPreviousPrescriptions(
  patientId: string, practitionerId: string | null, limit = 5,
): Promise<PreviousRx[]> {
  if (!patientId) return [];
  const { data, error } = await (supabase as unknown as Db)
    .from("prescriptions")
    .select("id,date,diagnosis,medicines,medications,advice,diet_advice,lifestyle_advice,practitioner_id,created_at")
    .eq("patient_id", patientId)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !Array.isArray(data)) {
    if (error) console.warn("Could not load previous prescriptions:", error.message ?? error);
    return [];
  }
  const rows = data.map(parsePreviousRow).filter((r: PreviousRx | null): r is PreviousRx => r !== null);
  if (practitionerId) {
    // Array.sort is stable, so each group keeps its newest-first order.
    rows.sort((a: PreviousRx, b: PreviousRx) =>
      Number(b.practitioner_id === practitionerId) - Number(a.practitioner_id === practitionerId));
  }
  return rows.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------
export type MedicineChange = { before: MedicineItem; after: MedicineItem };
export type MedicineDiff = { added: MedicineItem[]; removed: MedicineItem[]; changed: MedicineChange[] };

const nameKey = (m: { name: string; strength: string }) =>
  `${m.name} ${m.strength}`.trim().replace(/\s+/g, " ").toLowerCase();
const idKey = (m: MedicineItem) => (m.drug_id ?? "").trim().toLowerCase();

// Same medicine = same drug id, or (without ids on both) same lower-cased name + strength.
const same = (a: MedicineItem, b: MedicineItem) => {
  const ia = idKey(a);
  const ib = idKey(b);
  if (ia && ib) return ia === ib;
  return nameKey(a) === nameKey(b);
};

// Key order must not matter: the line parser and the form may build the same line in different order.
// The drug id is only a link, never something the doctor reads, so a difference in it alone is not a change.
const canon = (m: MedicineItem) =>
  JSON.stringify(Object.entries(m).filter(([k]) => k !== "drug_id").sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));

/** What differs between an earlier prescription's lines and the lines now: added, removed, and same medicine with another dose. */
export function diffMedicines(prev: MedicineItem[], current: MedicineItem[]): MedicineDiff {
  const left = [...prev];
  const diff: MedicineDiff = { added: [], removed: [], changed: [] };
  for (const cur of current) {
    // Prefer an exact twin so two lines of one drug pair up correctly.
    let at = left.findIndex((p) => same(p, cur) && canon(p) === canon(cur));
    if (at < 0) at = left.findIndex((p) => same(p, cur));
    if (at < 0) { diff.added.push(cur); continue; }
    const [before] = left.splice(at, 1);
    if (canon(before) !== canon(cur)) diff.changed.push({ before, after: cur });
  }
  diff.removed = left;
  return diff;
}

export const isSameDiff = (d: MedicineDiff) => d.added.length + d.removed.length + d.changed.length === 0;

/**
 * One line in words for the doctor: the medicine, its generic when it has one, how to take it and any
 * instruction (so "Once a week only" is never lost). Used by the history list and the "Changed" rows.
 */
export function describeLine(m: MedicineItem): string {
  const name = `${m.name} ${m.strength}`.trim();
  const generic = m.generic?.trim();
  return [
    generic && generic.toLowerCase() !== m.name.trim().toLowerCase() ? `${name} (${generic})` : name,
    doseText(m),
    m.instruction?.trim() && `Note: ${m.instruction.trim()}`,
  ].filter(Boolean).join(", ");
}
