// Turns a WHO eEML export into the row shape of import_kb_batch(). The Excel file says which medicines are on the
// list; the Word file adds their limits. One row per medicine and indication, so no limit sits in a second row the
// doctor never sees. Nothing is invented: what the export does not say is either left empty or reported as not found.
import { createHash } from "node:crypto";
import { alternativeNames, type Detail } from "./docx.ts";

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
  /** Rows whose limits the Word file did not have. */
  withoutDetails: number;
}

const HEADERS = {
  medicine: "medicinename",
  section: "emlsection",
  formulations: "formulations",
  condition: "indication",
  atc: "atccodes",
  combined: "combinedwith",
  status: "status",
} as const;
type Field = keyof typeof HEADERS;

const LIMITS = { condition_label: 200, medicine: 160, atc_code: 40, formulations: 2000, restrictions: 500 } as const;
export const NOT_FOUND = "Age and weight limits for this use were not found in the export: check list.essentialmeds.org.";
export const MORE_NOTES = "More notes apply: see list.essentialmeds.org.";

const headerKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
// Close to the database's kb_term_key: only used to give one indication one spelling within a file.
export const labelKey = (s: string) => oneLine(s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " "));
const pairKey = (medicine: string, indication: string) => `${labelKey(medicine)}|${labelKey(indication)}`;
const unique = (values: string[]) => [...new Set(values.map(oneLine).filter(Boolean))];

/** Every column is needed: without Status, removed medicines would load as current ones. */
export function findHeader(sheet: string[][]): { at: number; col: Record<Field, number> } {
  for (let at = 0; at < Math.min(sheet.length, 10); at++) {
    const keys = sheet[at].map(headerKey);
    const col = Object.fromEntries(Object.entries(HEADERS).map(([f, name]) => [f, keys.indexOf(name)])) as Record<Field, number>;
    if (Object.values(col).every((i) => i >= 0)) return { at, col };
  }
  throw new Error(`No header row with the columns ${Object.values(HEADERS).join(", ")} in the first 10 rows`);
}

/** Records by medicine and indication, both listed directly and as a therapeutic alternative of another one. */
function indexDetails(details: Detail[]) {
  const direct = new Map<string, Detail[]>(), alternative = new Map<string, Detail[]>();
  const put = (map: Map<string, Detail[]>, key: string, d: Detail) => map.set(key, [...(map.get(key) ?? []), d]);
  for (const d of details) {
    put(direct, pairKey(d.medicine, d.indication), d);
    for (const name of alternativeNames(d.alternatives)) put(alternative, pairKey(name, d.indication), d);
  }
  return { direct, alternative };
}

const AGE_WORDS: Record<string, string> = {
  "adolescents and adults": "adolescents and adults",
  "also recommended for children": "adults, also recommended for children",
};

interface Group {
  medicine: string;
  label: string;
  sections: string[];
  formulations: string[];
  atc: string[];
  combined: string[];
}

/** Whole notes only: a limit is never cut in the middle. */
function joinLimits(first: string[], notes: string[]): string | null {
  let out = first.join(". ");
  for (const [i, note] of notes.entries()) {
    const next = out ? `${out}. ${note}` : note;
    const room = i === notes.length - 1 ? LIMITS.restrictions : LIMITS.restrictions - MORE_NOTES.length - 2;
    if (next.length > room) return `${out}. ${MORE_NOTES}`;
    out = next;
  }
  return out || null;
}

export function buildRows(sheet: string[][], details: Detail[]): Built {
  const { at, col } = findHeader(sheet);
  const { direct, alternative } = indexDetails(details);
  const groups = new Map<string, Group>();
  const spelling = new Map<string, string>();
  const rejected: Record<string, number> = {};
  const reject = (why: string) => { rejected[why] = (rejected[why] ?? 0) + 1; };

  for (const line of sheet.slice(at + 1)) {
    const cell = (f: Field) => (line[col[f]] ?? "").trim();
    if (line.every((c) => !c.trim())) continue;
    const status = cell("status").toLowerCase();
    if (status === "removed") { reject("REMOVED_BY_WHO"); continue; }
    if (status !== "added") throw new Error(`Unknown Status value "${cell("status")}": check the export before loading`);
    const medicine = oneLine(cell("medicine"));
    let label = oneLine(cell("condition"));
    if (!medicine) { reject("NO_MEDICINE"); continue; }
    if (!labelKey(label)) { reject("NO_INDICATION"); continue; }
    if (medicine.length > LIMITS.medicine) { reject("MEDICINE_TOO_LONG"); continue; }
    if (label.length > LIMITS.condition_label) { reject("INDICATION_TOO_LONG"); continue; }
    label = spelling.get(labelKey(label)) ?? label;
    spelling.set(labelKey(label), label);

    const key = pairKey(medicine, label);
    const group = groups.get(key) ?? { medicine, label, sections: [], formulations: [], atc: [], combined: [] };
    group.sections.push(cell("section"));
    group.formulations.push(cell("formulations"));
    group.atc.push(cell("atc"));
    group.combined.push(cell("combined"));
    groups.set(key, group);
  }

  let withoutDetails = 0;
  const rows = [...groups].map(([key, g]): KbRow => {
    const own = direct.get(key);
    const records = own ?? alternative.get(key) ?? [];
    if (records.length === 0) withoutDetails++;

    const others = unique(g.combined);
    const alone = g.combined.some((c) => !c.trim());
    const ages = unique(records.map((r) => r.age));
    const ageLimits = unique(records.map((r) => r.ageRestriction));
    const weightLimits = unique(records.map((r) => r.weightRestriction));
    const limits = [
      others.length ? `${alone ? "Alone, or together with" : "Only together with"} ${others.join(", ")}` : "",
      ages.length ? `Listed for ${ages.map((a) => AGE_WORDS[a.toLowerCase()] ?? a.toLowerCase()).join("; ")}` : "",
      ageLimits.length ? `Age: ${ageLimits.join("; ")}` : "",
      weightLimits.length ? `Weight: ${weightLimits.join("; ")}` : "",
      !own && records.length ? `WHO lists it as an alternative to ${unique(records.map((r) => r.medicine)).join(", ")}` : "",
      records.length === 0 ? NOT_FOUND.replace(/\.$/, "") : "",
    ].filter(Boolean);
    // WHO writes a note about an alternative under the main medicine ("Atenolol should not be used ..." sits under
    // bisoprolol), so those that name this medicine are carried over too.
    const named = (alternative.get(key) ?? []).filter((r) => ` ${labelKey(r.footnote)} `.includes(` ${labelKey(g.medicine)} `));
    const notes = unique([...records, ...named].map((r) => r.footnote)).map((n) => n.replace(/\.$/, ""));

    const types = records.map((r) => r.listType.toLowerCase());
    const sections = g.sections.join(" | ");
    const formulations = unique(g.formulations.flatMap((f) => f.split("\n"))).reduce(
      (out, f) => (out.length + f.length + 1 > LIMITS.formulations ? out : out ? `${out}\n${f}` : f), "");
    const atc = unique(g.atc).find((a) => a.length <= LIMITS.atc_code) ?? null;
    return {
      source_ref: createHash("sha256").update(key).digest("hex").slice(0, 40),
      condition_label: g.label,
      medicine: g.medicine,
      icd11_code: null,
      atc_code: atc,
      list_type: types.includes("complementary") ? "complementary" : types.includes("core") ? "core" : null,
      children_list: /\[c\]/i.test(sections) || /\[children\]/i.test(g.label) || ages.some((a) => /child|newborn/i.test(a)),
      formulations: formulations || null,
      restrictions: joinLimits(limits, notes),
      aware_group: /reserve group/i.test(sections) ? "reserve" : /watch group/i.test(sections) ? "watch"
        : /access group/i.test(sections) ? "access" : null,
    };
  });
  return { rows, rejected, headers: sheet[at], withoutDetails };
}
