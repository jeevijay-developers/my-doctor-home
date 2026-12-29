// Turns the rows of a WHO eEML export into the row shape of import_kb_batch(). Columns are found by their header
// text, so their order does not matter and unknown columns are ignored. Nothing is invented: a cell that is not there
// stays empty.
import { createHash } from "node:crypto";

export interface KbRow {
  source_ref: string;
  condition_label: string;
  medicine: string;
  icd11_code: string | null;
  atc_code: string | null;
  list_type: "core" | "complementary" | null;
  children_list: boolean;
  formulations: string | null;
  restrictions: string | null;
  aware_group: "access" | "watch" | "reserve" | null;
}

export interface Built {
  rows: KbRow[];
  rejected: Record<string, number>;
  headers: string[];
}

const HEADERS = {
  medicine: ["medicine", "medicinename", "medicines", "inn", "name"],
  condition: ["indication", "indications"],
  icd11: ["icd11", "icd11code", "icd11codes"],
  atc: ["atc", "atccode", "atccodes"],
  listType: ["listtype", "list", "corecomplementary"],
  children: ["emlc", "childrenlist", "children", "status"],
  formulations: ["formulations", "formulation"],
  aware: ["antibioticgroups", "antibioticgroup", "aware", "awaregroup"],
  age: ["age"],
  ageRestriction: ["agerestriction"],
  weightRestriction: ["weightrestriction"],
} as const;

const LIMITS = { condition_label: 200, medicine: 160, icd11_code: 40, atc_code: 40 } as const;

const headerKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
// Close to the database's kb_term_key: only used to give one indication one spelling within a file.
export const labelKey = (s: string) => oneLine(s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " "));

/** The header row is the first of the top 10 rows naming both a medicine and an indication. */
export function findHeader(sheet: string[][]): { at: number; col: Partial<Record<keyof typeof HEADERS, number>> } {
  for (let at = 0; at < Math.min(sheet.length, 10); at++) {
    const keys = sheet[at].map(headerKey);
    const col: Partial<Record<keyof typeof HEADERS, number>> = {};
    for (const [field, names] of Object.entries(HEADERS) as [keyof typeof HEADERS, readonly string[]][]) {
      const i = names.map((n) => keys.indexOf(n)).find((x) => x >= 0);
      if (i !== undefined) col[field] = i;
    }
    if (col.medicine !== undefined && col.condition !== undefined) return { at, col };
  }
  throw new Error("No header row with a medicine and an indication column in the first 10 rows");
}

export function buildRows(sheet: string[][]): Built {
  const { at, col } = findHeader(sheet);
  const rows = new Map<string, KbRow>();
  const spelling = new Map<string, { label: string; icd11: string | null }>();
  const rejected: Record<string, number> = {};
  const reject = (why: string) => { rejected[why] = (rejected[why] ?? 0) + 1; };

  for (const line of sheet.slice(at + 1)) {
    const cell = (f: keyof typeof HEADERS) => (col[f] === undefined ? "" : (line[col[f] as number] ?? "").trim());
    if (line.every((c) => !c.trim())) continue;
    const medicine = oneLine(cell("medicine"));
    let label = oneLine(cell("condition"));
    if (!medicine) { reject("NO_MEDICINE"); continue; }
    if (!labelKey(label)) { reject("NO_INDICATION"); continue; }
    if (medicine.length > LIMITS.medicine) { reject("MEDICINE_TOO_LONG"); continue; }
    if (label.length > LIMITS.condition_label) { reject("INDICATION_TOO_LONG"); continue; }

    let icd11 = oneLine(cell("icd11")) || null;
    if (icd11 && icd11.length > LIMITS.icd11_code) icd11 = null;
    const key = labelKey(label);
    const known = spelling.get(key);
    if (known) ({ label, icd11 } = known);
    else spelling.set(key, { label, icd11 });

    const list = cell("listType").toLowerCase();
    const aware = cell("aware").toLowerCase();
    const restrictions = [cell("ageRestriction") && `Age: ${oneLine(cell("ageRestriction"))}`,
      cell("weightRestriction") && `Weight: ${oneLine(cell("weightRestriction"))}`].filter(Boolean).join("; ");
    const atc = oneLine(cell("atc"));
    // Rows that differ in who they are for (an adult and a children row) are both kept.
    const source_ref = createHash("sha256")
      .update(`${medicine.toLowerCase()}|${key}|${list}|${restrictions.toLowerCase()}`).digest("hex").slice(0, 40);
    if (rows.has(source_ref)) { reject("DUPLICATE"); continue; }
    rows.set(source_ref, {
      source_ref,
      condition_label: label,
      medicine,
      icd11_code: icd11,
      atc_code: atc && atc.length <= LIMITS.atc_code ? atc : null,
      list_type: list.includes("complementary") ? "complementary" : list.includes("core") ? "core" : null,
      children_list: /emlc|child/i.test(`${cell("children")} ${cell("listType")}`),
      formulations: cell("formulations").slice(0, 2000).trim() || null,
      restrictions: restrictions.slice(0, 500) || null,
      aware_group: /\baccess\b/.test(aware) ? "access" : /\bwatch\b/.test(aware) ? "watch" : /\breserve\b/.test(aware) ? "reserve" : null,
    });
  }
  return { rows: [...rows.values()], rejected, headers: sheet[at] };
}
