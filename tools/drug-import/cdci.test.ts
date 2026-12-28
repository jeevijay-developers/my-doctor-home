import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LIMITS,
  buildRows,
  mapForm,
  parseTsv,
  rowProblem,
  splitGeneric,
  translateRoute,
  type CdciFiles,
  type DrugRow,
} from "./cdci.ts";
import { batchSql, chunk, cliArgs, finishSql, findAnswer, parseArgs, tagFor } from "./load.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const fixture = (name: string) => readFileSync(here(`./fixtures/${name}`), "utf8");

const files = (): CdciFiles => ({
  brand: fixture("BrandMaster.txt"),
  product: fixture("ProductMaster.txt"),
  generic: fixture("GenericMaster.txt"),
  supplier: fixture("SupplierMaster.txt"),
  route: fixture("RouteOfAdministrationMaster.txt"),
});

describe("parseTsv", () => {
  it("reads a header row, ignores the trailing tab and CRLF line ends", () => {
    const out = parseTsv("Identifier\tProduct Name\t\r\n2001\tDolo\t\r\n2002\tAugmentin Duo\t\r\n");
    expect(out).toEqual([
      { Identifier: "2001", "Product Name": "Dolo" },
      { Identifier: "2002", "Product Name": "Augmentin Duo" },
    ]);
  });

  it("keeps empty cells, pads short lines, skips blank lines and a byte order mark", () => {
    const out = parseTsv("\uFEFFA\tB\tC\n1\t\t3\n\n4\n");
    expect(out).toEqual([
      { A: "1", B: "", C: "3" },
      { A: "4", B: "", C: "" },
    ]);
  });

  it("returns nothing for an empty file", () => {
    expect(parseTsv("")).toEqual([]);
    expect(parseTsv("Only a header\t\n")).toEqual([]);
  });
});

describe("mapForm", () => {
  it.each([
    ["powder for solution for injection", "Parenteral", "injection"],
    ["solution for infusion", undefined, "injection"],
    ["film-coated oral tablet", "Oral", "tablet"],
    ["Hard capsule", "Oral", "capsule"],
    ["oral suspension", "Oral", "syrup"],
    ["oral solution", undefined, "syrup"],
    ["elixir", "Oral", "syrup"],
    ["cream", "Topical", "ointment"],
    ["eye ointment", "Ophthalmic", "ointment"],
    ["gel", undefined, "ointment"],
    ["eye drops", "Ophthalmic", "drops"],
    ["oral drops", "Oral", "drops"],
    ["nasal spray", "Nasal", "other"],
    ["suspension for inhalation", "Inhalation", "other"],
    ["ophthalmic solution", "Ophthalmic", "other"],
    ["", undefined, "other"],
  ])("%s (%s) -> %s", (text, route, form) => {
    expect(mapForm(text, route)).toBe(form);
  });

  it("puts injection before tablet and tablet before syrup", () => {
    expect(mapForm("tablet for solution for injection")).toBe("injection");
    expect(mapForm("effervescent tablet for oral solution", "Oral")).toBe("tablet");
  });

  it("does not match a form word inside another word", () => {
    expect(mapForm("Gelusil")).toBe("other");
    expect(mapForm("Tabletop")).toBe("other");
  });
});

describe("splitGeneric", () => {
  it("splits a two-substance combination", () => {
    const r = splitGeneric("Amoxicillin 500 mg and clavulanic acid 125 mg oral tablet");
    expect(r.composition).toBe("Amoxicillin + Clavulanic acid");
    expect(r.strength).toBe("500 mg + 125 mg");
    expect(r.formWords).toBe("oral tablet");
  });

  it("reads a single substance", () => {
    const r = splitGeneric("Paracetamol 650 mg oral tablet");
    expect(r).toMatchObject({ composition: "Paracetamol", strength: "650 mg", formWords: "oral tablet" });
    expect(splitGeneric("Estradiol valerate 2 mg oral tablet")).toMatchObject({
      composition: "Estradiol valerate",
      strength: "2 mg",
      formWords: "oral tablet",
    });
  });

  it("keeps ratio strengths, percentages and other units", () => {
    expect(splitGeneric("Paracetamol 125 mg/5 mL oral suspension").strength).toBe("125 mg/5 mL");
    expect(splitGeneric("Insulin glargine 100 IU/mL solution for injection").strength).toBe("100 IU/mL");
    expect(splitGeneric("Sodium chloride 0.9% w/v solution for infusion")).toMatchObject({
      composition: "Sodium chloride",
      strength: "0.9%",
      formWords: "solution for infusion",
    });
    expect(splitGeneric("Levothyroxine 50 microgram oral tablet").strength).toBe("50 microgram");
    expect(splitGeneric("Ceftriaxone 1 g powder for solution for injection").strength).toBe("1 g");
  });

  it("joins three substances with ' + ' and accepts plus signs", () => {
    const r = splitGeneric("Paracetamol 325 mg + Tramadol 37.5 mg + Domperidone 10 mg oral tablet");
    expect(r.composition).toBe("Paracetamol + Tramadol + Domperidone");
    expect(r.strength).toBe("325 mg + 37.5 mg + 10 mg");
  });

  it("copes with a name that has no strength", () => {
    const r = splitGeneric("Oral rehydration salts powder for oral solution");
    expect(r.strength).toBeNull();
    expect(r.composition).toBe("Oral rehydration salts");
  });

  it("keeps a trailing substance that has no strength of its own", () => {
    const r = splitGeneric("Amoxicillin 500 mg and clavulanic acid oral tablet");
    expect(r.composition).toBe("Amoxicillin + Clavulanic acid");
    expect(r.strength).toBe("500 mg");
  });

  it("cuts a very long strength at a ' + ' boundary so every part is whole", () => {
    const many = Array.from({ length: 12 }, (_, i) => `Substance${i} 1000.5 mg/5 mL`).join(" and ");
    const r = splitGeneric(`${many} oral tablet`);
    expect((r.strength ?? "").length).toBeLessThanOrEqual(LIMITS.strength);
    for (const part of (r.strength ?? "").split(" + ")) expect(part).toBe("1000.5 mg/5 mL");
    expect(r.composition).toContain("Substance11");
  });

  it("drops a '/1 each' denominator and keeps the substances apart", () => {
    const r = splitGeneric("Aceclofenac 100 mg/1 each and drotaverine hydrochloride 80 mg/1 each oral tablet");
    expect(r.composition).toBe("Aceclofenac + Drotaverine hydrochloride");
    expect(r.strength).toBe("100 mg + 80 mg");
    expect(r.formWords).toBe("oral tablet");
  });

  it("keeps meaningful denominators such as /hour, /24 hour and /vial", () => {
    expect(splitGeneric("Fentanyl 75 microgram/hour transdermal patch")).toMatchObject({
      composition: "Fentanyl",
      strength: "75 microgram/hour",
      formWords: "transdermal patch",
    });
    expect(splitGeneric("Nicotine 21 mg/24 hour transdermal patch").strength).toBe("21 mg/24 hour");
    expect(splitGeneric("Rocuronium 50 mg/1 vial solution for injection").strength).toBe("50 mg/vial");
  });

  it("knows the units of the release and never reads a volume after a slash as a strength", () => {
    expect(splitGeneric("Interferon alfa-2a 3 mIU/0.5 mL solution for injection")).toMatchObject({
      composition: "Interferon alfa-2a",
      strength: "3 mIU/0.5 mL",
      formWords: "solution for injection",
    });
    expect(splitGeneric("Calcitriol 500 nanogram oral capsule").strength).toBe("500 nanogram");
    expect(splitGeneric("Colistimethate sodium 2 mIU powder for injection")).toMatchObject({
      composition: "Colistimethate sodium",
      strength: "2 mIU",
    });
    const pen = splitGeneric("Penicillin G (as penicillin G potassium) 5 million unit powder for injection");
    expect(pen.composition).toBe("Penicillin G (as penicillin G potassium)");
    expect(pen.strength).toBe("5 million unit");
    expect(splitGeneric("Heparin 5 kIU solution for injection").strength).toBe("5 kIU");
    expect(splitGeneric("Technetium 74 MBq solution for injection").strength).toBe("74 MBq");
    expect(splitGeneric("Latanoprost 50 microlitre eye drops").strength).toBe("50 microlitre");
    expect(splitGeneric("Potassium chloride 20 mmol solution for infusion").strength).toBe("20 mmol");
  });
});

describe("splitGeneric with w/w, w/v, thousands separators and MIU", () => {
  it("reads 'w/w' and 'w/v' after a percentage as part of the strength, not as a substance", () => {
    expect(splitGeneric("Diclofenac 1.16% w/w and menthol 5% w/w gel")).toMatchObject({
      composition: "Diclofenac + Menthol",
      strength: "1.16% + 5%",
      formWords: "gel",
      dropped: "",
    });
    expect(splitGeneric("Benzoyl peroxide 2.5% w/w and clindamycin 1% w/w gel").composition).toBe("Benzoyl peroxide + Clindamycin");
  });

  it("keeps a second substance that has no strength of its own after a w/v strength", () => {
    expect(splitGeneric("Lidocaine 2% w/v and adrenaline solution for injection")).toMatchObject({
      composition: "Lidocaine + Adrenaline",
      strength: "2%",
      dropped: "",
    });
    const ratio = splitGeneric("Lidocaine 2% w/v and adrenaline 1:200000 solution for injection");
    expect(ratio.composition.startsWith("Lidocaine + Adrenaline")).toBe(true);
  });

  it("reports text after the last strength that would otherwise be lost", () => {
    expect(splitGeneric("Zorbium 5 mg strange leftover tablet").dropped).toBe("strange leftover");
    const out = buildRows({
      brand: "Identifier\tBrand Name\tProduct Identifier\tSupplier Identifier\tGeneric Identifier\n",
      product: "Identifier\tProduct Name\n",
      generic: "Identifier\tGeneric Name\tRoute of Administration\n10\tZorbium 5 mg strange leftover tablet\t\n",
      supplier: "Identifier\tSupplier Name\n",
    });
    expect(out.warnings).toEqual({ NAME_PART_DROPPED: 1 });
  });

  it("reads numbers with thousands separators whole", () => {
    expect(splitGeneric("Heparin sodium 5,000 IU/mL solution for injection")).toMatchObject({
      composition: "Heparin sodium",
      strength: "5000 IU/mL",
    });
    expect(splitGeneric("Cholecalciferol 60,000 IU oral capsule")).toMatchObject({
      composition: "Cholecalciferol",
      strength: "60000 IU",
    });
  });

  it("reads a thousands separator in the denominator and drops form words before a connector", () => {
    expect(splitGeneric("Sodium chloride 6 g/1,000 mL and potassium chloride 0.4 g/1,000 mL solution for infusion")).toMatchObject({
      composition: "Sodium chloride + Potassium chloride",
      strength: "6 g/1000 mL + 0.4 g/1000 mL",
    });
    expect(splitGeneric("Metformin 500 mg extended-release and glimepiride 2 mg oral tablet")).toMatchObject({
      composition: "Metformin + Glimepiride",
      strength: "500 mg + 2 mg",
    });
  });

  it("keeps the source's spelling of mIU and MIU", () => {
    expect(splitGeneric("Colistimethate 2 MIU powder for injection").strength).toBe("2 MIU");
    expect(splitGeneric("Colistimethate 2 mIU powder for injection").strength).toBe("2 mIU");
  });
});

describe("buildRows on the fixture package", () => {
  const built = buildRows(files());
  const byCode = new Map(built.rows.map((r) => [r.source_code, r]));

  it("makes one brand row per brand and one generic-only row per generic", () => {
    expect(built.rows).toHaveLength(17);
    expect(built.rows.filter((r) => r.source_code.startsWith("b:"))).toHaveLength(8);
    expect(built.rows.filter((r) => r.source_code.startsWith("g:"))).toHaveLength(9);
    expect(built.problems).toEqual({});
    expect(built.warnings).toEqual({});
  });

  it("joins brand, product, generic and supplier", () => {
    expect(byCode.get("b:1001")).toEqual({
      source_code: "b:1001",
      generic_name: "Paracetamol",
      brand_name: "Dolo 650 mg oral tablet",
      product_name: "Dolo",
      composition: "Paracetamol",
      strength: "650 mg",
      form: "tablet",
      route: "Oral",
      manufacturer: "Micro Labs Ltd",
      is_nlem: true,
      is_jan_aushadhi: false,
      therapeutic_class: "Analgesic and antipyretic",
    });
    const combo = byCode.get("b:1002")!;
    expect(combo.generic_name).toBe("Amoxicillin + Clavulanic acid");
    expect(combo.strength).toBe("500 mg + 125 mg");
    expect(combo.product_name).toBe("Augmentin Duo");
    expect(combo.manufacturer).toBe("GlaxoSmithKline Pharmaceuticals Ltd");
    expect(combo.form).toBe("tablet");
  });

  it("writes the generic-only rows without a brand, product or maker", () => {
    expect(byCode.get("g:4003")).toEqual({
      source_code: "g:4003",
      generic_name: "Estradiol valerate",
      brand_name: null,
      product_name: null,
      composition: "Estradiol valerate",
      strength: "2 mg",
      form: "tablet",
      route: "Oral",
      manufacturer: null,
      is_nlem: false,
      is_jan_aushadhi: true,
      therapeutic_class: null,
    });
  });

  it("maps the real-shaped combination, patch, injection and capsule lines to exact rows", () => {
    expect(byCode.get("g:4006")).toMatchObject({
      generic_name: "Aceclofenac + Drotaverine hydrochloride",
      composition: "Aceclofenac + Drotaverine hydrochloride",
      strength: "100 mg + 80 mg",
      form: "tablet",
      route: "Oral",
    });
    expect(byCode.get("b:1006")).toMatchObject({ brand_name: "Zerodol-D oral tablet", product_name: "Zerodol-D", strength: "100 mg + 80 mg" });
    expect(byCode.get("b:1007")).toMatchObject({
      generic_name: "Fentanyl",
      strength: "75 microgram/hour",
      form: "other",
      route: "Transdermal",
    });
    expect(byCode.get("b:1008")).toMatchObject({
      generic_name: "Interferon alfa-2a",
      composition: "Interferon alfa-2a",
      strength: "3 mIU/0.5 mL",
      form: "injection",
      route: "Subcutaneous",
    });
    expect(byCode.get("g:4009")).toMatchObject({ generic_name: "Calcitriol", strength: "500 nanogram", form: "capsule", route: "Oral" });
  });

  it("translates route codes through the route master and joins several", () => {
    expect(byCode.get("b:1004")!.route).toBe("Intravenous + Intramuscular");
    expect(byCode.get("b:1005")!.route).toBe("Oral");
    expect(byCode.get("b:1005")!.form).toBe("syrup");
  });

  it("keeps no stray slash, bare number or unit in any composition part", () => {
    for (const r of built.rows) {
      for (const part of (r.composition ?? "").split(" + ")) {
        expect(part).not.toMatch(/^\//);
        expect(part).not.toMatch(/^\d+(?:\.\d+)?\s*[A-Za-z%]*$/);
      }
    }
  });

  it("maps forms from the generic's dose form", () => {
    expect(byCode.get("b:1004")!.form).toBe("injection");
    expect(byCode.get("b:1005")!.form).toBe("syrup");
    expect(byCode.get("b:1005")!.strength).toBe("125 mg/5 mL");
  });

  it("leaves a too-long therapeutic role empty and flags NLEM and Jan Aushadhi", () => {
    expect(byCode.get("b:1005")!.therapeutic_class).toBeNull();
    expect(byCode.get("g:4001")!.is_nlem).toBe(true);
    expect(byCode.get("g:4002")!.is_nlem).toBe(false);
    expect(byCode.get("b:1003")!.is_jan_aushadhi).toBe(true);
  });

  it("never exceeds a drug_master limit and gives every row a valid form", () => {
    for (const r of built.rows) expect(rowProblem(r)).toBeNull();
  });

  it("never carries a schedule", () => {
    for (const r of built.rows) expect(Object.keys(r)).not.toContain("schedule_class");
  });
});

describe("buildRows with awkward data", () => {
  const generic = (rows: string[]) =>
    ["Identifier\tGeneric Name\tRoute of Administration\tDose Form\tTherapeutic Role\tSource/ Regulatory", ...rows].join("\n");
  const brand = (rows: string[]) =>
    ["Identifier\tBrand Name\tProduct Identifier\tSupplier Identifier\tGeneric Identifier", ...rows].join("\n");

  it("counts a brand whose generic is missing and drops it", () => {
    const out = buildRows({
      brand: brand(["1\tOrphan 5 mg tablet\t\t\t999"]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tParacetamol 500 mg oral tablet\tOral\tTablet\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
    });
    expect(out.rows.map((r) => r.source_code)).toEqual(["g:10"]);
    expect(out.problems).toEqual({ GENERIC_MISSING: 1 });
  });

  it("shortens generic_name and composition only at a whole substance name, and counts it", () => {
    const many = Array.from({ length: 20 }, (_, i) => `Substance number ${String.fromCharCode(65 + i)} 5 mg`).join(" and ");
    const out = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic([`10\t${many} oral tablet\t\tTablet\t\t`]),
      supplier: "Identifier\tSupplier Name\n",
    });
    const row = out.rows[0];
    expect(row.generic_name.length).toBeLessThanOrEqual(LIMITS.generic_name);
    for (const part of row.generic_name.split(" + ")) expect(part).toMatch(/^Substance number [A-T]$/);
    for (const part of row.strength!.split(" + ")) expect(part).toBe("5 mg");
    expect(out.warnings.GENERIC_TRUNCATED).toBe(1);
    expect(out.warnings.STRENGTH_TRUNCATED).toBe(1);
    expect(out.warnings.COMPOSITION_TRUNCATED).toBeUndefined();
  });

  it("counts rows that the database will treat as the same drug", () => {
    const out = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic([
        "10\tMetformin 500 mg oral tablet\tOral\tTablet\t\t",
        "11\tMetformin 500 mg prolonged-release oral tablet\tOral\tTablet\t\t",
      ]),
      supplier: "Identifier\tSupplier Name\n",
    });
    expect(out.warnings.DUPLICATE_IDENTITY).toBe(1);
  });

  it("clips over-long text so the database limits hold", () => {
    const long = "A".repeat(400);
    const out = buildRows({
      brand: brand([`1\t${long}\t5\t6\t10`]),
      product: `Identifier\tProduct Name\n5\t${long}\n`,
      generic: generic([`10\tParacetamol 500 mg oral tablet\t${long}\tTablet\t\t`]),
      supplier: `Identifier\tSupplier Name\n6\t${long}\n`,
    });
    const row = out.rows.find((r) => r.source_code === "b:1")!;
    expect(row.brand_name!.length).toBeLessThanOrEqual(LIMITS.brand_name);
    expect(row.product_name!.length).toBeLessThanOrEqual(LIMITS.product_name);
    expect(row.manufacturer!.length).toBeLessThanOrEqual(LIMITS.manufacturer);
    expect(row.route!.length).toBeLessThanOrEqual(LIMITS.route);
    for (const r of out.rows) expect(rowProblem(r)).toBeNull();
  });

  it("falls back to the word 'oral' in the name when a route code is unknown, and counts it", () => {
    const out = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tParacetamol 125 mg/5 mL oral suspension\t99999999\t385023001\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
      route: "Identifier\tRoute Name\n26643006\tOral\n",
    });
    expect(out.rows[0]).toMatchObject({ route: null, form: "syrup" });
    expect(out.warnings).toEqual({ ROUTE_UNKNOWN: 1 });
  });

  it("counts a name that still holds a number with an unknown unit", () => {
    const out = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tZorbium 12 zorkons oral tablet\t26643006\t\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
      route: "Identifier\tRoute Name\n26643006\tOral\n",
    });
    expect(out.warnings).toEqual({ STRENGTH_UNIT_UNKNOWN: 1 });
  });

  it("keeps only whole route names when several routes do not fit in 40 characters", () => {
    const out = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tCeftriaxone 1 g powder for solution for injection\t1+2+3\t\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
      route: "Identifier\tRoute Name\n1\tIntravenous\n2\tIntramuscular\n3\tSubcutaneous\n",
    });
    expect(out.rows[0].route).toBe("Intravenous + Intramuscular");
    expect(out.warnings).toEqual({ ROUTE_TRUNCATED: 1 });
    const fits = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tCeftriaxone 1 g powder for solution for injection\t1+2\t\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
      route: "Identifier\tRoute Name\n1\tIntravenous\n2\tIntramuscular\n",
    });
    expect(fits.rows[0].route).toBe("Intravenous + Intramuscular");
    expect(fits.warnings).toEqual({});
  });

  it("counts a brand whose product or supplier id is not found", () => {
    const out = buildRows({
      brand: brand(["1\tOrphan 5 mg tablet\t77\t88\t10"]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tParacetamol 500 mg oral tablet\tOral\tTablet\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
    });
    const row = out.rows.find((r) => r.source_code === "b:1")!;
    expect(row.product_name).toBeNull();
    expect(row.manufacturer).toBeNull();
    expect(out.warnings).toEqual({ PRODUCT_MISSING: 1, SUPPLIER_MISSING: 1 });
    expect(out.problems).toEqual({});
  });

  it("stops with a clear message when an expected column is missing", () => {
    const ok = {
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic([]),
      supplier: "Identifier\tSupplier Name\n",
    };
    expect(() => buildRows({ ...ok, brand: "Identifier\tBrand Name\tProduct Identifier\tSupplier Identifier\n" })).toThrow(
      /BrandMaster\.txt has no "Generic Identifier"/,
    );
    expect(() => buildRows({ ...ok, generic: "Identifier\tGeneric Name\n" })).toThrow(/GenericMaster\.txt has no "Route of Administration"/);
    expect(() => buildRows({ ...ok, supplier: "" })).toThrow(/SupplierMaster\.txt is empty/);
  });

  it("drops a generic whose name is too short and counts it", () => {
    const out = buildRows({
      brand: brand([]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tX\tOral\tTablet\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
    });
    expect(out.rows).toEqual([]);
    expect(out.problems).toEqual({ GENERIC_NAME: 1 });
  });

  it("collapses whitespace and removes control characters", () => {
    const out = buildRows({
      brand: brand(["1\t  Dolo\u0000   650 mg\u0007  tablet \t\t\t10"]),
      product: "Identifier\tProduct Name\n",
      generic: generic(["10\tParacetamol 650 mg oral tablet\tOral\tTablet\t\t"]),
      supplier: "Identifier\tSupplier Name\n",
    });
    expect(out.rows.find((r) => r.source_code === "b:1")!.brand_name).toBe("Dolo 650 mg tablet");
  });

  it("flags a row that breaks a limit", () => {
    const bad: DrugRow = {
      source_code: "b:1",
      generic_name: "Paracetamol",
      brand_name: null,
      product_name: null,
      composition: null,
      strength: "x".repeat(61),
      form: "tablet",
      route: null,
      manufacturer: null,
      is_nlem: false,
      is_jan_aushadhi: false,
      therapeutic_class: null,
    };
    expect(rowProblem(bad)).toBe("STRENGTH");
    expect(rowProblem({ ...bad, strength: null, form: "pill" as never })).toBe("FORM");
    expect(rowProblem({ ...bad, strength: null, generic_name: "P" })).toBe("GENERIC_NAME");
  });
});

describe("translateRoute", () => {
  const names = new Map([
    ["1", "Oral"],
    ["2", "Intravenous"],
  ]);
  it("translates codes, keeps words and refuses unknown codes", () => {
    expect(translateRoute("1", names)).toBe("Oral");
    expect(translateRoute("1+2", names)).toBe("Oral + Intravenous");
    expect(translateRoute("Oral", names)).toBe("Oral");
    expect(translateRoute("1+9", names)).toBeNull();
    expect(translateRoute("", names)).toBeNull();
  });
});

describe("loader helpers", () => {
  it("splits rows into batches of at most the given size", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });

  it("builds the batch call with dollar quoting that the data cannot close", () => {
    const rows = [{ generic_name: "Paracetamol $tag$ 'quoted' \\ back", source_code: "b:1" }];
    const sql = batchSql(rows, "2026-12-15", "abc123");
    expect(sql).toContain("public.import_drug_source_batch('nrces', '2026-12-15'::date, $abc123$");
    expect(sql).toContain("$abc123$::jsonb");
    // The payload round-trips through the quoting.
    const body = sql.slice(sql.indexOf("$abc123$") + 8, sql.lastIndexOf("$abc123$"));
    expect(JSON.parse(body)).toEqual(rows);
  });

  it("picks a tag that does not appear in the payload", () => {
    const payload = JSON.stringify(["$d1$ and $d2$"]);
    const seen: string[] = [];
    let n = 0;
    const tag = tagFor(payload, () => {
      n += 1;
      const t = n < 3 ? `d${n}` : "free";
      seen.push(t);
      return t;
    });
    expect(tag).toBe("free");
    expect(seen).toEqual(["d1", "d2", "free"]);
  });

  it("builds the finish call", () => {
    expect(finishSql("2026-12-15", "a".repeat(64))).toBe(
      `SELECT public.finish_drug_source_release('nrces', '2026-12-15'::date, '${"a".repeat(64)}') AS result;\n`,
    );
  });

  it("finds the batch answer in the CLI output", () => {
    const answer = { inserted: 3, updated: 1, skipped: 0, rejected: [] };
    expect(findAnswer(JSON.stringify({ rows: [{ result: answer }] }))).toEqual(answer);
    expect(findAnswer(JSON.stringify([{ result: JSON.stringify(answer) }]))).toEqual(answer);
    expect(findAnswer(`noise\n${JSON.stringify({ rows: [{ result: answer }] })}\n`)).toEqual(answer);
    expect(findAnswer("nothing here")).toBeNull();
  });

  it("asks the CLI for JSON and quotes the path only when a shell is used", () => {
    expect(cliArgs("C:\\My Files\\b.sql", true)).toEqual(["supabase", "db", "query", "--linked", "-o", "json", "-f", '"C:\\My Files\\b.sql"']);
    const plain = cliArgs("/tmp/b.sql", false);
    expect(plain).toContain("-o");
    expect(plain[plain.indexOf("-o") + 1]).toBe("json");
    expect(plain[plain.length - 1]).toBe("/tmp/b.sql");
  });

  it("finds the answer in the real CLI shape: a JSON array with notice lines around it", () => {
    const answer = { inserted: 3, updated: 0, skipped: 0, skipped_rows: [], rejected: [] };
    const out = `Initialising login role...\n${JSON.stringify([{ result: answer }])}\nA new version of the CLI is available: v2.118.0\n`;
    expect(findAnswer(out)).toEqual(answer);
    expect(findAnswer("map[inserted:3 rejected:[] skipped:0]")).toBeNull();
  });

  it("parses and validates the arguments", () => {
    expect(parseArgs(["--dir", "x", "--release", "2026-12-15", "--dry-run"])).toMatchObject({
      dir: "x",
      release: "2026-12-15",
      dryRun: true,
      batchSize: 1000,
    });
    expect(() => parseArgs(["--release", "2026-12-15"])).toThrow(/--dir/);
    expect(() => parseArgs(["--dir", "x"])).toThrow(/--release/);
    expect(() => parseArgs(["--dir", "x", "--release", "2026-02-31"])).toThrow(/--release/);
    expect(() => parseArgs(["--dir", "x", "--release", "2026-12-15", "--batch-size", "5000"])).toThrow(/batch/);
    expect(() => parseArgs(["--dir", "x", "--release", "2026-12-15", "--nope"])).toThrow(/--nope/);
  });
});

describe("the loader CLI", () => {
  it("dry-runs the fixture package without touching the database", () => {
    const out = execFileSync(
      process.execPath,
      [here("./load.ts"), "--dir", here("./fixtures"), "--release", "2026-12-15", "--dry-run"],
      { encoding: "utf8", env: { ...process.env, PATH: "" } },
    );
    expect(out).toMatch(/dry run/i);
    expect(out).toMatch(/17 rows/);
    expect(out).toMatch(/1 batch/);
    expect(out).toMatch(/sha256/);
    expect(out).toMatch(/database was not touched/i);
  });

  it("refuses to go on when the build looks incomplete, unless told to", () => {
    expect(() =>
      execFileSync(process.execPath, [here("./load.ts"), "--dir", here("./fixtures/incomplete"), "--release", "2026-12-15", "--dry-run"], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    ).toThrow(/does not look complete/);
  });

  it("goes on with an incomplete build when --allow-incomplete is given", () => {
    const out = execFileSync(
      process.execPath,
      [here("./load.ts"), "--dir", here("./fixtures/incomplete"), "--release", "2026-12-15", "--dry-run", "--allow-incomplete"],
      { encoding: "utf8", stdio: "pipe" },
    );
    expect(out).toMatch(/database was not touched/i);
  });

  it("refuses a build that leaves out more than 5% of the records, unless told to", () => {
    const dir = mkdtempSync(join(tmpdir(), "drug-import-test-"));
    try {
      for (const name of readdirSync(here("./fixtures"))) {
        if (!name.endsWith(".txt")) continue;
        let text = fixture(name);
        // Three one-letter generic names cannot become rows (GENERIC_NAME): well over 5% of the records.
        if (name === "GenericMaster.txt") text = text.replace(/\s*$/, "\n") + "9001\tX\t\t\t\t\t\t\t\t\t\t\t\n9002\tY\t\t\t\t\t\t\t\t\t\t\t\n9003\tZ\t\t\t\t\t\t\t\t\t\t\t\n";
        writeFileSync(join(dir, name), text);
      }
      const run = (extra: string[]) =>
        execFileSync(process.execPath, [here("./load.ts"), "--dir", dir, "--release", "2026-12-15", "--dry-run", ...extra], {
          encoding: "utf8",
          stdio: "pipe",
        });
      expect(() => run([])).toThrow(/does not look complete/);
      expect(run(["--allow-incomplete"])).toMatch(/database was not touched/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a folder that lacks the package", () => {
    expect(() =>
      execFileSync(process.execPath, [here("./load.ts"), "--dir", here("../"), "--release", "2026-12-15", "--dry-run"], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    ).toThrow();
  });
});
