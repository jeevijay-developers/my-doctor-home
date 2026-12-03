import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseExpiry, parsePharmacyCsv, pharmacyImportTemplate, pharmacyItemKey } from "./pharmacyCsv";

describe("parsePharmacyCsv", () => {
  it("reads a valid catalog-only row (no stock)", () => {
    const r = parsePharmacyCsv("Item Name,Form,Pack Size\nParacetamol 500,Tablet,10");
    expect(r.fileError).toBeNull();
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      name: "Paracetamol 500", form: "tablet", packSize: 10, openingStockQty: 0, scheduleClass: "none", unitOfMeasure: "unit",
    });
  });

  it("requires batch fields when opening stock is present", () => {
    const r = parsePharmacyCsv("Item Name,Form,Pack Size,Opening Stock Qty\nAmoxicillin,Capsule,10,50");
    expect(r.rows).toHaveLength(0);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].messages.join(" ")).toMatch(/batch/i);
  });

  it("reads a full stock row and defaults cost to MRP, flagged as assumed", () => {
    const r = parsePharmacyCsv(
      "Item Name,Form,Pack Size,Batch No,Expiry,MRP,Qty\nAmoxicillin,Cap,10,B1,15/03/2027,\"1,250.50\",50",
    );
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({
      form: "capsule", batchNumber: "B1", expiryDate: "2027-03-15", mrp: 1250.5, openingStockQty: 50, costPrice: null, costPriceAssumed: true,
    });
  });

  it("keeps an explicit cost price and does not flag it", () => {
    const r = parsePharmacyCsv("Item Name,Form,Pack Size,Batch No,Expiry,MRP,Qty,Cost Price\nA1,Tablet,10,B1,15/03/2027,50,5,31.5");
    expect(r.rows[0]).toMatchObject({ costPrice: 31.5, costPriceAssumed: false });
  });

  it("names the missing Item Name column; Form and Pack Size are optional", () => {
    const r = parsePharmacyCsv("Form,Pack Size\nTablet,10");
    expect(r.fileError).toMatch(/Item Name/);
    expect(r.fileError).not.toMatch(/Form|Pack Size/);
  });

  it("assumes pack size 1 when the file has no Pack Size column and says so", () => {
    const r = parsePharmacyCsv("Item Name,Batch No.,Exp. Date,MRP,Qty\nMontair LC Tab,MT8801,30/06/2027,215,40\nDigene Gel,DG1,28/02/2028,132,50");
    expect(r.fileError).toBeNull();
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.packSize, x.packSizeAssumed])).toEqual([[1, true], [1, true]]);
    expect(r.packSizeAssumedCount).toBe(2);
  });

  it("does not flag pack size when the column exists", () => {
    const r = parsePharmacyCsv("Item Name,Pack Size\nA1,10");
    expect(r.rows[0]).toMatchObject({ packSize: 10, packSizeAssumed: false });
    expect(r.packSizeAssumedCount).toBe(0);
  });

  it("still rejects bad or blank values in a Pack Size column that exists", () => {
    const r = parsePharmacyCsv("Item Name,Pack Size\nGood,10\nZero,0\nBlank,\nText,abc");
    expect(r.rows).toHaveLength(1);
    expect(r.errors.map((e) => e.name)).toEqual(["Zero", "Blank", "Text"]);
    expect(r.errors[0].messages.join(" ")).toMatch(/Pack Size/);
  });

  it("honours a larger row limit for the comparison tool", () => {
    const body = Array.from({ length: 1500 }, (_, i) => `Item ${i},Tablet`).join("\n");
    expect(parsePharmacyCsv(`Item Name,Form\n${body}`).fileError).toMatch(/at most 1000/);
    expect(parsePharmacyCsv(`Item Name,Form\n${body}`, { maxRows: 20000 }).rows).toHaveLength(1500);
  });

  it("reports empty and header-only files", () => {
    expect(parsePharmacyCsv("").fileError).toMatch(/empty/i);
    expect(parsePharmacyCsv("Item Name,Form,Pack Size").fileError).toMatch(/no item rows/i);
  });

  it("rejects bad values with the original line number and keeps good rows", () => {
    const r = parsePharmacyCsv("Item Name,Form,Pack Size\nGood Item,Tablet,10\nBad Item,Pill,0");
    expect(r.rows).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ line: 3, name: "Bad Item" });
    expect(r.errors[0].messages.join(" ")).toMatch(/Form/);
    expect(r.errors[0].messages.join(" ")).toMatch(/Pack Size/);
  });

  it("rejects an over-long name and unknown schedule", () => {
    const r = parsePharmacyCsv(`Item Name,Form,Pack Size,Schedule\n${"x".repeat(121)},Tablet,10,Z`);
    expect(r.errors[0].messages.join(" ")).toMatch(/120/);
    expect(r.errors[0].messages.join(" ")).toMatch(/Schedule/);
  });

  it("matches header names loosely and ignores unknown columns", () => {
    const r = parsePharmacyCsv("ITEM_NAME, form ,Pack-Size,Rack No\nParacetamol,tablet,10,A1");
    expect(r.fileError).toBeNull();
    expect(r.rows).toHaveLength(1);
  });

  it("refuses files with more than 1000 rows", () => {
    const body = Array.from({ length: 1001 }, (_, i) => `Item ${i},Tablet,10`).join("\n");
    expect(parsePharmacyCsv(`Item Name,Form,Pack Size\n${body}`).fileError).toMatch(/at most 1000/);
  });
});

describe("parseExpiry", () => {
  it("reads numeric day-first and ISO dates", () => {
    expect(parseExpiry("15/03/2027")).toBe("2027-03-15");
    expect(parseExpiry("15-03-2027")).toBe("2027-03-15");
    expect(parseExpiry("2027-03-15")).toBe("2027-03-15");
  });
  it("reads month-name dates", () => {
    expect(parseExpiry("15-Mar-2027")).toBe("2027-03-15");
    expect(parseExpiry("1 March 2027")).toBe("2027-03-01");
  });
  it("treats month-only expiry as the last day of the month", () => {
    expect(parseExpiry("03/2027")).toBe("2027-03-31");
    expect(parseExpiry("02/28")).toBe("2028-02-29");
    expect(parseExpiry("Mar-2027")).toBe("2027-03-31");
  });
  it("refuses impossible dates", () => {
    expect(parseExpiry("31/02/2027")).toBeNull();
    expect(parseExpiry("13/2027")).toBeNull();
    expect(parseExpiry("soon")).toBeNull();
  });
});

describe("pharmacyItemKey", () => {
  it("matches the SQL unique-index identity", () => {
    expect(pharmacyItemKey("Paracetamol 500", "500mg", "tablet", "Cipla"))
      .toBe(pharmacyItemKey(" paracetamol 500 ", "500mg", "tablet", "Cipla"));
    expect(pharmacyItemKey("A", null, "tablet", null)).toBe(pharmacyItemKey("A", " ", "tablet", ""));
    expect(pharmacyItemKey("A", "5mg", "tablet", null)).not.toBe(pharmacyItemKey("A", "10mg", "tablet", null));
  });
});

describe("pharmacyImportTemplate", () => {
  it("round-trips through the parser", () => {
    const t = pharmacyImportTemplate();
    expect(t).toContain("Item Name");
    const r = parsePharmacyCsv(t);
    expect(r.fileError).toBeNull();
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ expiryDate: "2027-03-15", openingStockQty: 200, costPrice: 35 });
    expect(r.rows[1]).toMatchObject({ scheduleClass: "h1", unitOfMeasure: "strip", openingStockQty: 0 });
  });
});

describe("ERP / accounting-software exports", () => {
  it("finds the header below title rows and ignores a totals row", () => {
    const csv = [
      "ABC PHARMA,,,,",
      "Stock Report as on 01/12/2026,,,,",
      ",,,,",
      "Product,Pack,Batch,Exp,MRP,Cl.Stock",
      "PARACETAMOL 500 TAB,10'S,B1,03/27,35.50,120",
      "AMOXY 250 CAP,1x10,B2,Mar-2027,80,30",
      "Grand Total,,,,,150",
    ].join("\n");
    const r = parsePharmacyCsv(csv);
    expect(r.fileError).toBeNull();
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ name: "PARACETAMOL 500 TAB", packSize: 10, openingStockQty: 120, expiryDate: "2027-03-31", mrp: 35.5 });
    expect(r.rows[1]).toMatchObject({ packSize: 10, expiryDate: "2027-03-31" });
  });

  it("infers the form from the item name, else Other, when there is no Form column", () => {
    const r = parsePharmacyCsv("Item Name,Pack\nCALPOL 500 TABS,10\nCOUGH SYP,1\nDICLO INJ,1\nHAND CREAM,1");
    expect(r.rows.map((x) => x.form)).toEqual(["tablet", "syrup", "injection", "other"]);
  });

  it("still refuses an unknown value in a Form column that is present", () => {
    const r = parsePharmacyCsv("Item Name,Form,Pack\nX,Pill,10");
    expect(r.errors[0].messages.join(" ")).toMatch(/Form/);
  });

  it("reads pack strings", () => {
    const r = parsePharmacyCsv("Item Name,Pack\nAA,10's\nBB,10S\nCC,1*15\nDD,60ML\nEE,10 TAB\nFF,15 x 10");
    expect(r.rows.map((x) => x.packSize)).toEqual([10, 10, 15, 60, 10, 10]);
  });

  it("recognises Tally / Busy style headers", () => {
    const csv = "Particulars,Batch Name,Expiry Date,Closing Quantity,Packing,MRP\nDOLO 650,D9,2027-03,50,15,30";
    const r = parsePharmacyCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ name: "DOLO 650", batchNumber: "D9", openingStockQty: 50, packSize: 15 });
  });

  it("maps common unit words and reads Excel date serials", () => {
    const r = parsePharmacyCsv("Item Name,Pack,Unit\nAA,1,NOS\nBB,1,STRP\nCC,1,Strips");
    expect(r.rows.map((x) => x.unitOfMeasure)).toEqual(["unit", "strip", "strip"]);
    expect(parseExpiry("46477")).toBe("2027-03-31");
    expect(parseExpiry("2027-03")).toBe("2027-03-31");
  });
});

// The ten sample exports live in docs/pharmacy-import-samples (gitignored, so only present on the
// machine that built them); the block is skipped when they are not there.
const sampleDir = [
  path.resolve(process.cwd(), "docs/pharmacy-import-samples"),
  path.resolve(process.cwd(), "../../../docs/pharmacy-import-samples"),
].find((d) => fs.existsSync(path.join(d, "01_clean_template_with_stock.csv")));

describe.skipIf(!sampleDir)("documented sample exports", () => {
  const parse = (f: string) => parsePharmacyCsv(fs.readFileSync(path.join(sampleDir as string, f), "utf8"));
  const expected: Record<string, [rows: number, errors: number, assumed: number] | string> = {
    "01_clean_template_with_stock.csv": [12, 0, 0],
    "02_catalog_only_no_stock.csv": [6, 0, 0],
    "03_marg_style_title_rows_batches.csv": [9, 0, 0],
    "04_tally_style.csv": [4, 0, 0],
    "05_busy_style.csv": [5, 0, 5], // was: Missing required column(s): Pack Size
    "06_errors_and_edge_cases.csv": [5, 9, 0],
    "07_header_only.csv": "no item rows",
    "08_missing_pack_column.csv": [1, 0, 1], // was: Missing required column(s): Pack Size
    "09_too_many_rows_1001.csv": "at most 1000",
    "10_exactly_1000_rows.csv": [1000, 0, 0],
  };
  for (const [file, exp] of Object.entries(expected)) {
    it(file, () => {
      const r = parse(file);
      if (typeof exp === "string") expect(r.fileError).toMatch(exp);
      else expect([r.rows.length, r.errors.length, r.packSizeAssumedCount]).toEqual(exp);
    });
  }
});
