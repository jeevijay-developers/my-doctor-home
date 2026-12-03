// Pure helpers for "Dispense from prescription": prescription medicines are free text, so each one
// is matched to a catalog item (pharmacy_items) before dispensing.
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import type { PharmacySaleLineInput } from "./dispensing";

export interface CatalogMatchItem {
  id: string;
  name: string;
  brand_name: string | null;
  generic_name: string | null;
}

const FORM_WORDS = new Set([
  "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules", "syrup", "syp", "susp",
  "suspension", "inj", "injection", "drops", "drop", "cream", "ointment", "oint", "gel", "lotion",
  "powder", "sachet", "spray", "solution", "sol", "tb", "cp", "mg", "mcg", "ml", "gm", "g", "iu",
]);

/** Lowercase, drop dosage forms and strengths ("Tab. Paracetamol 500 mg" -> "paracetamol"). */
export function normalizeMedicineName(s: string): string {
  const tokens = s
    .toLowerCase()
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .filter((t) => !FORM_WORDS.has(t) && !/^\d+$/.test(t));
  return tokens.join(" ");
}

function scoreCandidate(query: string, candidate: string): number {
  if (!query || !candidate) return 0;
  if (query === candidate) return 100;
  if (candidate.startsWith(query) || query.startsWith(candidate)) return 80;
  const q = new Set(query.split(" "));
  const c = new Set(candidate.split(" "));
  let common = 0;
  q.forEach((t) => { if (c.has(t)) common += 1; });
  if (common === 0) return 0;
  const overlap = common / Math.max(q.size, c.size);
  return overlap >= 0.5 ? 40 + 30 * overlap : 0;
}

/** Best catalog item for a free-text medicine name, or null when nothing is close. */
export function suggestCatalogMatch<T extends CatalogMatchItem>(medicineName: string, items: T[]): T | null {
  const q = normalizeMedicineName(medicineName);
  if (!q) return null;
  let best: T | null = null;
  let bestScore = 0;
  for (const item of items) {
    const score = Math.max(
      ...[item.name, item.brand_name, item.generic_name].map((v) => scoreCandidate(q, normalizeMedicineName(v ?? ""))),
    );
    if (score <= 0) continue;
    if (score > bestScore || (score === bestScore && best && item.id < best.id)) {
      best = item;
      bestScore = score;
    }
  }
  return best;
}

/** Doses per day x days when both are set, otherwise 1. */
export function defaultQuantity(m: Pick<MedicineItem, "morning" | "afternoon" | "evening" | "durationDays">): number {
  const perDay = m.morning + m.afternoon + m.evening;
  return perDay > 0 && m.durationDays > 0 ? perDay * m.durationDays : 1;
}

export interface DispenseRow {
  itemId: string | null;
  qty: number;
  skip: boolean;
}

export function buildSaleLines(rows: DispenseRow[]): PharmacySaleLineInput[] {
  return rows
    .filter((r) => !r.skip && r.itemId && Number.isFinite(r.qty) && r.qty > 0)
    .map((r) => ({ itemId: r.itemId as string, qty: r.qty }));
}

const storageKey = (clinicId: string) => `pharmacy.dispenseMatch.${clinicId}`;

/** normalized medicine name -> catalog item id, remembered per clinic in this browser. */
export function loadRememberedMatches(clinicId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(storageKey(clinicId));
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

export function rememberMatches(clinicId: string, matches: { medicineName: string; itemId: string }[]): void {
  try {
    const current = loadRememberedMatches(clinicId);
    for (const m of matches) {
      const key = normalizeMedicineName(m.medicineName);
      if (key) current[key] = m.itemId;
    }
    localStorage.setItem(storageKey(clinicId), JSON.stringify(current));
  } catch {
    // storage unavailable or full: remembering is a convenience only
  }
}
