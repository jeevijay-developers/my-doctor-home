import { describe, expect, it } from "vitest";
import { buildRows } from "./eeml";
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

describe("buildRows", () => {
  const head = ["Medicine name", "Indication", "ICD11", "ATC codes", "List type", "Antibiotic groups", "Age restriction"];
  it("maps a row and finds the header below a title line", () => {
    const { rows } = buildRows([["Export"], head, ["Zzkbcillin", "Zzkb  pneumonia", "ZZ1", "J00", "Complementary", "ACCESS", "> 1\nmonth"]]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ medicine: "Zzkbcillin", condition_label: "Zzkb pneumonia", icd11_code: "ZZ1", atc_code: "J00",
      list_type: "complementary", aware_group: "access", restrictions: "Age: > 1 month", children_list: false });
  });
  it("gives one indication one spelling and drops duplicates and incomplete rows", () => {
    const { rows, rejected } = buildRows([head,
      ["Zzkbcillin", "Zzkb type-2", "A1"], ["Zzkbmycin", "Zzkb Type 2", "A2"], ["zzkbcillin", "zzkb type 2", ""],
      ["", "Zzkb", ""], ["Zzkbx", "", ""], ["x".repeat(161), "Zzkb", ""], ["", "", ""]]);
    expect(rows.map((r) => [r.condition_label, r.icd11_code])).toEqual([["Zzkb type-2", "A1"], ["Zzkb type-2", "A1"]]);
    expect(rejected).toEqual({ DUPLICATE: 1, NO_MEDICINE: 1, NO_INDICATION: 1, MEDICINE_TOO_LONG: 1 });
  });
  it("keeps an adult and a children row of the same medicine", () => {
    const { rows } = buildRows([head, ["Zzkbcillin", "Zzkb", "", "", "Core", "", ""], ["Zzkbcillin", "Zzkb", "", "", "Core", "", "> 8 years"]]);
    expect(rows).toHaveLength(2);
  });
  it("throws without the two needed columns", () => {
    expect(() => buildRows([["A", "B"], ["1", "2"]])).toThrow(/No header row/);
  });
});
