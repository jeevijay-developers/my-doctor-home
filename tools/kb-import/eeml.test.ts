import { describe, expect, it } from "vitest";
import { alternativeNames, parseDetails, type Detail } from "./docx";
import { buildRows, MORE_NOTES, NOT_FOUND } from "./eeml";
import { readXlsx } from "./xlsx";

// A zip with stored (uncompressed) entries is enough for the reader; it does not check CRCs.
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

describe("readXlsx", () => {
  it("reads shared, rich, inline and numeric cells and keeps gaps", () => {
    const buf = zip({
      "xl/sharedStrings.xml": "<sst><si><t>Medicine</t></si><si><r><t>Zzkb</t></r><r><t xml:space=\"preserve\">cillin &amp; co</t></r></si></sst>",
      "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Indication</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"/><c r="C2"><v>5</v></c></row></sheetData></worksheet>',
    });
    expect(readXlsx(buf)).toEqual([["Medicine", "", "Indication"], ["Zzkbcillin & co", "", "5"]]);
  });
  it("refuses a file that is not a zip", () => {
    expect(() => readXlsx(Buffer.from("<html>error</html>".repeat(3)))).toThrow(/Not an .xlsx/);
  });
});

const head = ["Medicine name", "EML section", "Formulations", "Indication", "ATC codes", "Combined with", "Status"];
const line = (medicine: string, indication: string, extra: { section?: string; form?: string; with?: string; status?: string } = {}) =>
  [medicine, extra.section ?? "Zzkb medicines", extra.form ?? "", indication, "J00", extra.with ?? "", extra.status ?? "Added"];
const detail = (medicine: string, indication: string, extra: Partial<Detail> = {}): Detail => ({
  medicine, indication, listType: "Core", age: "Adolescents and adults", ageRestriction: "", weightRestriction: "",
  footnote: "", alternatives: "", ...extra,
});

describe("Word export", () => {
  it("reads one record per medicine and indication, and the names of its alternatives", () => {
    const records = parseDetails(["Zzkb section", "Zzkbcillin", "Indication", "Zzkb fever", "List type", "Core", "Age", "Adolescents and adults",
      "Age restriction", "", "> 8 years", "Weight restriction", "", "Therapeutic alternatives", "zzkbmycin (ATC codes: J00)",
      "", "Zzkbdine", "Indication", "Zzkb cough", "Footnote", "Zzkb note"]);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ medicine: "Zzkbcillin", indication: "Zzkb fever", ageRestriction: "> 8 years", weightRestriction: "" });
    expect(records[1]).toMatchObject({ medicine: "Zzkbdine", footnote: "Zzkb note" });
    expect(alternativeNames(records[0].alternatives)).toEqual(["zzkbmycin"]);
    expect(alternativeNames("The recommendation is for this specific medicine")).toEqual([]);
  });
});

describe("buildRows", () => {
  it("never loads a medicine WHO removed, and refuses a status it does not know", () => {
    const built = buildRows([head, line("zzkbcillin", "Zzkb"), line("zzkbold", "Zzkb", { status: "Removed" })], []);
    expect(built.rows.map((r) => r.medicine)).toEqual(["zzkbcillin"]);
    expect(built.rejected).toEqual({ REMOVED_BY_WHO: 1 });
    expect(() => buildRows([head, line("zzkbcillin", "Zzkb", { status: "Deferred" })], [])).toThrow(/Unknown Status/);
  });
  it("makes one row per medicine and indication with every limit on it", () => {
    const { rows } = buildRows(
      [["Export"], head,
        line("zzkbcillin", "Zzkb  fever", { form: "Oral: 1 mg", section: "Watch group antibiotics" }),
        line("Zzkbcillin", "zzkb fever", { form: "Oral: 2 mg", with: "zzkbmycin" })],
      [detail("Zzkbcillin", "Zzkb fever", { ageRestriction: "> 8 years", footnote: "Zzkb note." }),
        detail("Zzkbcillin", "Zzkb fever", { listType: "Complementary", age: "Newborn (< 1 month)", weightRestriction: "> 3 kg" })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ condition_label: "Zzkb fever", list_type: "complementary", children_list: true,
      aware_group: "watch", formulations: "Oral: 1 mg\nOral: 2 mg", atc_code: "J00",
      restrictions: "Alone, or together with zzkbmycin. Listed for adolescents and adults; newborn (< 1 month). Age: > 8 years. Weight: > 3 kg. Zzkb note" });
  });
  it("takes an alternative's limits from the medicine it is listed under", () => {
    const { rows, withoutDetails } = buildRows([head, line("zzkbmycin", "Zzkb")],
      [detail("Zzkbcillin", "Zzkb", { ageRestriction: "> 1 month", alternatives: "zzkbmycin (ATC codes: J00)" })]);
    expect(withoutDetails).toBe(0);
    expect(rows[0].restrictions).toBe("Listed for adolescents and adults. Age: > 1 month. WHO lists it as an alternative to Zzkbcillin");
  });
  it("carries a note about an alternative from the medicine it is written under", () => {
    const main = detail("Zzkbcillin", "Zzkb", { footnote: "Zzkbmycin is not first choice.", alternatives: "zzkbmycin (ATC codes: J00)" });
    const { rows } = buildRows([head, line("zzkbmycin", "Zzkb")], [detail("Zzkbmycin", "Zzkb"), main]);
    expect(rows[0].restrictions).toBe("Listed for adolescents and adults. Zzkbmycin is not first choice");
  });
  it("says so when the limits are not in the export, and never borrows them from another use", () => {
    const { rows, withoutDetails } = buildRows([head, line("zzkbcillin", "Zzkb")], [detail("Zzkbcillin", "Zzkb other", { ageRestriction: "> 8 years" })]);
    expect(withoutDetails).toBe(1);
    expect(rows[0].restrictions).toBe(NOT_FOUND.replace(/\.$/, ""));
  });
  it("drops whole notes, never part of one, when they do not fit", () => {
    const { rows } = buildRows([head, line("zzkbcillin", "Zzkb")],
      [detail("Zzkbcillin", "Zzkb", { footnote: "first note" }), detail("Zzkbcillin", "Zzkb", { footnote: "y".repeat(480) })]);
    expect(rows[0].restrictions).toBe(`Listed for adolescents and adults. first note. ${MORE_NOTES}`);
    expect(rows[0].restrictions!.length).toBeLessThanOrEqual(500);
  });
  it("throws when a column is missing", () => {
    expect(() => buildRows([head.slice(0, 6), line("a", "b")], [])).toThrow(/No header row/);
  });
});
