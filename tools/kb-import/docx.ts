// Reads the Word export of the WHO eEML. The Excel export has no age group, age or weight restriction, list type or
// footnote; this one does. Text only: nothing in the file is executed or followed.
import { decodeXml, unzip } from "./xlsx.ts";

export interface Detail {
  medicine: string;
  indication: string;
  listType: string;
  age: string;
  ageRestriction: string;
  weightRestriction: string;
  footnote: string;
  alternatives: string;
}

const LABELS: Record<string, keyof Detail | "other"> = {
  "Indication": "indication",
  "List type": "listType",
  "Footnote": "footnote",
  "Formulations": "other",
  "Antibiotic groups": "other",
  "Chemical agent": "other",
  "Age": "age",
  "Age restriction": "ageRestriction",
  "Weight restriction": "weightRestriction",
  "Therapeutic alternatives": "alternatives",
};

/** The paragraphs of the document, in order. */
export function docxLines(buf: Buffer): string[] {
  const part = unzip(buf).get("word/document.xml");
  if (!part) throw new Error("Not a .docx file (no word/document.xml)");
  return [...part().matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) =>
    [...p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
      // The export writes some characters escaped twice ("&amp;lt;").
      .map((t) => decodeXml(decodeXml(t[1]))).join("").replace(/\s+/g, " ").trim());
}

/** One record per medicine and indication. A record starts on the line above "Indication". */
export function parseDetails(lines: string[]): Detail[] {
  const filled = lines.filter((l) => l !== "" && l !== ".");
  const starts = filled.flatMap((l, i) => (l === "Indication" && i > 0 ? [i - 1] : []));
  return starts.map((start, n) => {
    const record: Detail = { medicine: filled[start], indication: "", listType: "", age: "", ageRestriction: "", weightRestriction: "", footnote: "", alternatives: "" };
    let field: keyof Detail | "other" = "other";
    for (const line of filled.slice(start + 1, starts[n + 1] ?? filled.length)) {
      if (Object.hasOwn(LABELS, line)) field = LABELS[line];
      else if (field !== "other") record[field] = record[field] ? `${record[field]} ${line}` : line;
    }
    return record;
  });
}

/** The medicine names in a "Therapeutic alternatives" cell: each is followed by its ATC codes. */
export const alternativeNames = (cell: string): string[] =>
  cell.split(/\(ATC codes:[^)]*\)/).slice(0, -1).map((n) => n.trim()).filter(Boolean);
