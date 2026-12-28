// Parser for the NRCeS "Common Drug Codes for India" flat-file package (tab-separated files). Pure functions, no
// dependencies, no file or database access: load.ts reads the files and sends the rows. Runs under Node type
// stripping, so only erasable TypeScript syntax is used here (no enums, no parameter properties).
//
// The rows it builds match what public.import_drug_source_batch accepts and respect every drug_master limit.
// There is deliberately NO schedule_class: the source has no schedule, so the database stores the schedule as unknown.

export type Form = "tablet" | "capsule" | "syrup" | "injection" | "ointment" | "drops" | "other";

export interface DrugRow {
  source_code: string;
  generic_name: string;
  brand_name: string | null;
  product_name: string | null;
  composition: string | null;
  strength: string | null;
  form: Form;
  route: string | null;
  manufacturer: string | null;
  is_nlem: boolean;
  is_jan_aushadhi: boolean;
  therapeutic_class: string | null;
}

export interface CdciFiles {
  brand: string;
  product: string;
  generic: string;
  supplier: string;
  /** RouteOfAdministrationMaster.txt: turns the route codes of GenericMaster.txt into names. */
  route?: string;
}

export interface BuildResult {
  rows: DrugRow[];
  /** reason -> count, for every record that could not become a row. */
  problems: Record<string, number>;
  /** reason -> count, for generics that became rows with something missing (an unknown route code, an unknown unit). */
  warnings: Record<string, number>;
}

// drug_master limits (20261224140200_erx_drug_master.sql, 20261226130900_erx_drug_source_import.sql).
export const LIMITS = {
  generic_name: 160,
  brand_name: 160,
  product_name: 160,
  composition: 500,
  strength: 60,
  route: 40,
  manufacturer: 160,
  therapeutic_class: 120,
  source_code: 100,
} as const;

const FORMS: readonly string[] = ["tablet", "capsule", "syrup", "injection", "ointment", "drops", "other"];

// ---- text helpers -----------------------------------------------------------------------------

// Removes control characters, collapses whitespace, trims.
function clean(value: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  return (value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

// Cuts to a length without leaving a dangling connector or space at the end.
function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  return value.slice(0, max).replace(/[\s+,;&/]+$/, "").trimEnd();
}

// Joins whole parts with " + " and stops before the first part that would not fit, so every part shown is complete.
function joinWhole(parts: string[], max: number): string | null {
  let out = "";
  for (const p of parts) {
    const next = out === "" ? p : `${out} + ${p}`;
    if (next.length > max) break;
    out = next;
  }
  return out === "" ? null : out;
}

function orNull(value: string): string | null {
  return value === "" ? null : value;
}

function capitalise(value: string): string {
  return value === "" ? value : value.charAt(0).toUpperCase() + value.slice(1);
}

// ---- TSV --------------------------------------------------------------------------------------

/**
 * Reads a tab-separated file with a header row. Every record is an object keyed by the header names. Line ends may be
 * CRLF, most lines end with a tab (an extra empty column that is ignored), blank lines are skipped, short lines are
 * padded with empty cells and a leading byte order mark is removed. There is no quoting in these files.
 */
export function parseTsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const headerLine = lines.shift();
  if (headerLine === undefined) return [];
  const headers = headerLine.split("\t").map((h) => h.trim());
  while (headers.length > 0 && headers[headers.length - 1] === "") headers.pop();
  if (headers.length === 0) return [];
  const out: Record<string, string>[] = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    const cells = line.split("\t");
    const record: Record<string, string> = {};
    headers.forEach((h, i) => {
      record[h] = (cells[i] ?? "").trim();
    });
    out.push(record);
  }
  return out;
}

// Header names are matched loosely (case, spaces and punctuation ignored) so "Source/ Regulatory" and
// "source regulatory" are the same column.
function key(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function field(record: Record<string, string>, ...names: string[]): string {
  const wanted = names.map(key);
  for (const h of Object.keys(record)) {
    if (wanted.includes(key(h))) return record[h];
  }
  return "";
}

function headersOf(text: string): string[] {
  const first = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)[0] ?? "";
  return first.split("\t").map((h) => h.trim()).filter((h) => h !== "");
}

/** Stops with a clear message when a file does not have a column the parser needs. Each group is one column and its aliases. */
function requireColumns(fileName: string, text: string, groups: string[][]): void {
  const headers = headersOf(text);
  const have = new Set(headers.map(key));
  if (headers.length === 0) throw new Error(`${fileName} is empty or has no header row`);
  for (const names of groups) {
    if (!names.some((n) => have.has(key(n)))) {
      throw new Error(`${fileName} has no "${names[0]}" column (found: ${headers.join(", ")})`);
    }
  }
}

// ---- forms ------------------------------------------------------------------------------------

const word = (w: string) => new RegExp(`(?<![a-z0-9])(?:${w})(?![a-z0-9])`, "i");
const RE_INJECTION = word("injections?|infusions?|injectable");
const RE_TABLET = word("tablets?|tabs?");
const RE_CAPSULE = word("capsules?|caps");
const RE_ORAL_LIQUID = word("syrups?|suspensions?|solutions?|elixirs?|linctus");
const RE_OINTMENT = word("ointments?|creams?|gels?|lotions?|pastes?");
const RE_DROPS = word("drops?");
const RE_ORAL = word("oral(?:ly)?");

/**
 * Maps a dose form (or a product name that contains one) to a drug_master form. Precedence: injection or infusion,
 * tablet, capsule, an oral liquid (syrup, suspension, solution, elixir, linctus) when the route is oral, ointment
 * (also cream, gel, lotion, paste), drops, everything else is "other". When no route is given, the word "oral" in the
 * text counts as an oral route.
 */
export function mapForm(doseFormOrName: string, route?: string | null): Form {
  const text = clean(doseFormOrName);
  if (RE_INJECTION.test(text)) return "injection";
  if (RE_TABLET.test(text)) return "tablet";
  if (RE_CAPSULE.test(text)) return "capsule";
  const routeText = clean(route);
  const oral = routeText !== "" ? RE_ORAL.test(routeText) : RE_ORAL.test(text);
  if (oral && RE_ORAL_LIQUID.test(text)) return "syrup";
  if (RE_OINTMENT.test(text)) return "ointment";
  if (RE_DROPS.test(text)) return "drops";
  return "other";
}

// ---- generic names ----------------------------------------------------------------------------

// "<n> <unit>" with an optional "/<n> <word>" denominator: 500 mg, 0.9%, 125 mg/5 mL, 100 IU/mL, 75 microgram/hour,
// 100 mg/1 each, 3 mIU/0.5 mL, 5 million unit. A volume straight after a "/" is never read as a strength of its own.
const UNITS =
  "micrograms?|mcg|nanograms?|mg|g|miu|kiu|iu|million\\s+units?|million\\s+iu|units?|microlit(?:er|re)s?|ul|nl|ml|cg|mbq|kbq|mmol|meq|%";
// A number may have thousands separators (5,000 IU); "w/w", "w/v" and "v/v" after a strength belong to it.
const NUMBER = "\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?";
const STRENGTH_RE = new RegExp(
  `(?<![A-Za-z0-9./,])(${NUMBER})\\s*(${UNITS})(?![A-Za-z])(?:\\s*(?:w\\/w|w\\/v|v\\/v)(?![A-Za-z]))?(?:\\s*\\/\\s*(${NUMBER})?\\s*([A-Za-z][A-Za-z0-9]*))?`,
  "gi",
);

const UNIT_NAMES: Record<string, string> = {
  iu: "IU",
  ml: "mL",
  l: "L",
  ul: "uL",
  nl: "nL",
  mbq: "MBq",
  kbq: "kBq",
  meq: "mEq",
};

function unitText(unit: string): string {
  const raw = unit.replace(/\s+/g, " ");
  const u = raw.toLowerCase();
  // "mIU" (milli) and "MIU" (million) differ only by case, so the source's own spelling is kept.
  if (u === "miu" || u === "kiu") return raw;
  if (u === "million iu") return "million IU";
  return UNIT_NAMES[u] ?? u;
}

function strengthText(m: RegExpExecArray): string {
  const unit = unitText(m[2]);
  const amount = m[1].replace(/,/g, "");
  let out = unit === "%" ? `${amount}%` : `${amount} ${unit}`;
  const per = m[4] === undefined ? "" : unitText(m[4]);
  const perAmount = m[3] === undefined ? undefined : m[3].replace(/,/g, "");
  // "/1 each" says nothing; "/mL", "/hour", "/24 hour" and "/1,000 mL" are part of the strength.
  if (per !== "" && per !== "each" && unit !== "%") out += `/${perAmount !== undefined && perAmount !== "1" ? `${perAmount} ` : ""}${per}`;
  return out;
}

// Words that describe the dose form or route and are not part of a substance name.
const FORM_WORDS = new Set(
  (
    "tablet tablets capsule capsules oral film-coated film coated chewable dispersible orodispersible effervescent " +
    "extended-release modified-release prolonged-release delayed-release sustained-release gastro-resistant " +
    "enteric-coated injection injectable infusion solution suspension syrup powder for concentrate drops drop eye ear " +
    "nasal ophthalmic otic cream ointment gel lotion paste spray inhalation granules sachet topical vaginal rectal " +
    "suppository pessary emulsion elixir linctus w/v w/w v/v solid liquid pre-filled prefilled syringe pen vial " +
    "ampoule cartridge dose and parenteral transdermal patch lozenge"
  ).split(" "),
);

const CONNECTOR = /^(?:and|with|plus|\+|&|,)\s+|^[+&,]\s*/i;

// Removes dose-form words from the end of a text. Returns what is left and the words removed.
function peelForms(text: string): { rest: string; forms: string } {
  const tokens = clean(text).split(" ").filter(Boolean);
  const peeled: string[] = [];
  while (tokens.length > 0) {
    const t = tokens[tokens.length - 1].toLowerCase().replace(/[,;]+$/, "");
    if (!FORM_WORDS.has(t) || t === "and") break;
    peeled.unshift(tokens.pop() as string);
  }
  return { rest: tokens.join(" "), forms: peeled.join(" ") };
}

// Removes dose-form words from the start of a text (a connector such as "and" stops it).
function dropLeadingForms(text: string): string {
  const tokens = clean(text).split(" ").filter(Boolean);
  while (tokens.length > 0) {
    const t = tokens[0].toLowerCase().replace(/[,;]+$/, "");
    if (!FORM_WORDS.has(t) || t === "and") break;
    tokens.shift();
  }
  return tokens.join(" ");
}

function substanceName(raw: string): string {
  let name = clean(raw);
  let before: string;
  do {
    before = name;
    name = name.replace(CONNECTOR, "").trim();
  } while (name !== before);
  name = name.replace(/[\s+,&-]+$/, "").trim();
  return capitalise(name.replace(/\s+(?:and|&|\+)\s+/gi, " + "));
}

export interface GenericParts {
  composition: string;
  /** The substance names, whole, in order (composition is these joined with " + "). */
  names: string[];
  /** The strengths, whole, in order. */
  strengths: string[];
  strength: string | null;
  formWords: string;
  /** Text after the last strength that is neither dose-form words nor a connector plus a substance (and so is lost). */
  dropped: string;
}

/**
 * Splits a generic name such as "Amoxicillin 500 mg and clavulanic acid 125 mg oral tablet" into the substance names
 * joined with " + " (composition), the strengths joined the same way (whole strengths only, up to 60 characters) and the trailing
 * dose-form words.
 */
export function splitGeneric(genericName: string): GenericParts {
  const text = clean(genericName);
  const matches = Array.from(text.matchAll(STRENGTH_RE));
  if (matches.length === 0) {
    const { rest, forms } = peelForms(text);
    const only = substanceName(rest !== "" ? rest : text);
    return { composition: only, names: only === "" ? [] : [only], strengths: [], strength: null, formWords: forms, dropped: "" };
  }

  const names: string[] = [];
  const strengths: string[] = [];
  let cursor = 0;
  for (const m of matches) {
    let between = text.slice(cursor, m.index);
    // Dose-form words written before a connector ("500 mg extended-release and glimepiride") are not a substance.
    if (cursor > 0) between = dropLeadingForms(between);
    const name = substanceName(between);
    if (name !== "") names.push(name);
    strengths.push(strengthText(m as RegExpExecArray));
    cursor = (m.index ?? 0) + m[0].length;
  }

  // What follows the last strength: usually the dose form, sometimes one more substance without a strength.
  const tail = text.slice(cursor).trim();
  const { rest, forms } = peelForms(tail);
  let dropped = "";
  if (rest !== "" && CONNECTOR.test(rest)) {
    const extra = substanceName(rest);
    if (extra !== "") names.push(extra);
  } else if (rest !== "") {
    dropped = rest;
  }

  return {
    composition: names.join(" + "),
    names,
    strengths,
    strength: joinWhole(strengths, LIMITS.strength),
    formWords: forms,
    dropped,
  };
}

// ---- building rows ----------------------------------------------------------------------------

/** The first limit a row breaks (an uppercase reason), or null. Mirrors the checks the database makes. */
export function rowProblem(row: DrugRow): string | null {
  if (row.source_code.trim() === "" || row.source_code.length > LIMITS.source_code) return "SOURCE_CODE";
  if (row.generic_name.trim().length < 2 || row.generic_name.length > LIMITS.generic_name) return "GENERIC_NAME";
  if (!FORMS.includes(row.form)) return "FORM";
  if ((row.brand_name ?? "").length > LIMITS.brand_name) return "BRAND_NAME";
  if ((row.product_name ?? "").length > LIMITS.product_name) return "PRODUCT_NAME";
  if ((row.composition ?? "").length > LIMITS.composition) return "COMPOSITION";
  if ((row.strength ?? "").length > LIMITS.strength) return "STRENGTH";
  if ((row.route ?? "").length > LIMITS.route) return "ROUTE";
  if ((row.manufacturer ?? "").length > LIMITS.manufacturer) return "MANUFACTURER";
  if ((row.therapeutic_class ?? "").length > LIMITS.therapeutic_class) return "THERAPEUTIC_CLASS";
  return null;
}

const ROUTE_NAME_COLUMNS = ["Route of Administration Name", "Route Name", "Name", "Route of Administration", "Route", "Description", "Term"];

/** Identifier -> name from RouteOfAdministrationMaster.txt. */
function routeNames(text: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (text === undefined) return map;
  for (const r of parseTsv(text)) {
    const id = clean(field(r, "Identifier"));
    let name = clean(field(r, ...ROUTE_NAME_COLUMNS));
    if (name === "") {
      const other = Object.keys(r).find((h) => key(h) !== "identifier" && clean(r[h]) !== "");
      name = other ? clean(r[other]) : "";
    }
    if (id !== "" && name !== "") map.set(id, name);
  }
  return map;
}

/**
 * The release stores the route as SNOMED codes, joined with "+" when there are several. Codes become names through the
 * route master; text that is already words is kept. Returns null for an empty route or when a code is unknown.
 */
export function translateRoute(raw: string, names: Map<string, string>): string | null {
  const text = clean(raw);
  if (text === "") return null;
  if (!/^\d+(?:\s*\+\s*\d+)*$/.test(text)) return text;
  const out: string[] = [];
  for (const code of text.split("+")) {
    const name = names.get(code.trim());
    if (name === undefined) return null;
    out.push(name);
  }
  return out.join(" + ");
}

function byId(records: Record<string, string>[]): Map<string, Record<string, string>> {
  const map = new Map<string, Record<string, string>>();
  for (const r of records) {
    const id = clean(field(r, "Identifier"));
    if (id !== "") map.set(id, r);
  }
  return map;
}

interface GenericInfo {
  generic_name: string;
  composition: string | null;
  strength: string | null;
  form: Form;
  route: string | null;
  therapeutic_class: string | null;
  is_nlem: boolean;
  is_jan_aushadhi: boolean;
}

function readGeneric(
  record: Record<string, string>,
  names: Map<string, string>,
  warn: (reason: string) => void,
): GenericInfo | string {
  const name = clean(field(record, "Generic Name"));
  const parts = splitGeneric(name);
  // Whole substance names only: a name that would not fit is left out and counted, never cut in the middle of a word.
  const whole = (max: number) => joinWhole(parts.names, max) ?? clip(parts.names[0] ?? parts.composition, max);
  const composition = whole(LIMITS.composition);
  const genericName = whole(LIMITS.generic_name);
  if (genericName.length < 2) return "GENERIC_NAME";
  if (genericName !== parts.composition) warn("GENERIC_TRUNCATED");
  if (composition !== parts.composition) warn("COMPOSITION_TRUNCATED");
  if (parts.strength !== null && parts.strength !== parts.strengths.join(" + ")) warn("STRENGTH_TRUNCATED");
  const rawRoute = clean(field(record, "Route of Administration", "Route"));
  const translated = translateRoute(rawRoute, names);
  if (rawRoute !== "" && translated === null) warn("ROUTE_UNKNOWN");
  // Whole route names only: a name that would not fit is left out and counted, never cut in the middle of a word.
  const routeParts = (translated ?? "").split(" + ").filter((p) => p !== "");
  let route = joinWhole(routeParts, LIMITS.route) ?? "";
  if (route === "" && routeParts.length > 0) route = clip(routeParts[0], LIMITS.route);
  if (routeParts.length > 0 && route.split(" + ").length < routeParts.length) warn("ROUTE_TRUNCATED");
  // The dose form is a code in the release; only words in it are useful to the form mapping.
  const rawDoseForm = clean(field(record, "Dose Form"));
  const doseForm = /^[\d+\s]*$/.test(rawDoseForm) ? "" : rawDoseForm;
  if (parts.dropped !== "") warn("NAME_PART_DROPPED");
  // A number left in the substance names means a strength whose unit is not known here.
  if (/(?<![A-Za-z0-9.-])\d/.test(composition)) warn("STRENGTH_UNIT_UNKNOWN");
  const role = clean(field(record, "Therapeutic Role"));
  const regulatory = clean(field(record, "Source/ Regulatory", "Source Regulatory", "Source"));
  return {
    generic_name: genericName,
    composition: orNull(composition),
    strength: parts.strength,
    form: mapForm(`${doseForm} ${name}`, translated),
    route: orNull(route),
    therapeutic_class: role !== "" && role.length <= LIMITS.therapeutic_class ? role : null,
    is_nlem: /(?<![a-z])nlem(?![a-z])/i.test(regulatory),
    is_jan_aushadhi: /jan\s*aushadhi/i.test(regulatory),
  };
}

/**
 * Joins the files into drug_master rows: Brand -> Product (product_name) -> Generic (generic_name, composition,
 * strength, form, route, therapeutic class, flags) -> Supplier (manufacturer), plus one generic-only row per generic.
 * Brand rows have source_code "b:<brand id>", generic-only rows "g:<generic id>". A record that cannot become a row is
 * left out and counted in `problems`.
 */
export function buildRows(files: CdciFiles): BuildResult {
  requireColumns("BrandMaster.txt", files.brand, [
    ["Identifier"],
    ["Brand Name"],
    ["Generic Identifier"],
    ["Product Identifier"],
    ["Supplier Identifier"],
  ]);
  requireColumns("ProductMaster.txt", files.product, [["Identifier"], ["Product Name"]]);
  requireColumns("SupplierMaster.txt", files.supplier, [["Identifier"], ["Supplier Name"]]);
  requireColumns("GenericMaster.txt", files.generic, [
    ["Identifier"],
    ["Generic Name"],
    ["Route of Administration", "Route"],
  ]);
  if (files.route !== undefined) requireColumns("RouteOfAdministrationMaster.txt", files.route, [["Identifier"]]);

  const problems: Record<string, number> = {};
  const problem = (reason: string) => {
    problems[reason] = (problems[reason] ?? 0) + 1;
  };
  const warnings: Record<string, number> = {};
  const warn = (reason: string) => {
    warnings[reason] = (warnings[reason] ?? 0) + 1;
  };
  const rows: DrugRow[] = [];
  const names = routeNames(files.route);

  const products = byId(parseTsv(files.product));
  const suppliers = byId(parseTsv(files.supplier));
  const genericRecords = byId(parseTsv(files.generic));

  const generics = new Map<string, GenericInfo>();
  for (const [id, record] of genericRecords) {
    const info = readGeneric(record, names, warn);
    if (typeof info === "string") {
      problem(info);
      continue;
    }
    generics.set(id, info);
    const row: DrugRow = {
      source_code: `g:${id}`,
      generic_name: info.generic_name,
      brand_name: null,
      product_name: null,
      composition: info.composition,
      strength: info.strength,
      form: info.form,
      route: info.route,
      manufacturer: null,
      is_nlem: info.is_nlem,
      is_jan_aushadhi: info.is_jan_aushadhi,
      therapeutic_class: info.therapeutic_class,
    };
    const bad = rowProblem(row);
    if (bad) problem(bad);
    else rows.push(row);
  }

  const brandRows: DrugRow[] = [];
  for (const record of parseTsv(files.brand)) {
    const id = clean(field(record, "Identifier"));
    const brandName = clean(field(record, "Brand Name"));
    if (id === "" || brandName === "") {
      problem("BRAND_INVALID");
      continue;
    }
    const generic = generics.get(clean(field(record, "Generic Identifier")));
    if (!generic) {
      problem("GENERIC_MISSING");
      continue;
    }
    const product = products.get(clean(field(record, "Product Identifier")));
    const supplier = suppliers.get(clean(field(record, "Supplier Identifier")));
    if (clean(field(record, "Product Identifier")) !== "" && !product) warn("PRODUCT_MISSING");
    if (clean(field(record, "Supplier Identifier")) !== "" && !supplier) warn("SUPPLIER_MISSING");
    const productName = product ? clean(field(product, "Product Name")) : "";
    const manufacturer = supplier ? clean(field(supplier, "Supplier Name")) : "";
    const row: DrugRow = {
      source_code: `b:${id}`,
      generic_name: generic.generic_name,
      brand_name: clip(brandName, LIMITS.brand_name),
      product_name: orNull(clip(productName, LIMITS.product_name)),
      composition: generic.composition,
      strength: generic.strength,
      form: generic.form,
      route: generic.route,
      manufacturer: orNull(clip(manufacturer, LIMITS.manufacturer)),
      is_nlem: generic.is_nlem,
      is_jan_aushadhi: generic.is_jan_aushadhi,
      therapeutic_class: generic.therapeutic_class,
    };
    const bad = rowProblem(row);
    if (bad) problem(bad);
    else brandRows.push(row);
  }

  // Rows the database will treat as the same drug (same generic, brand, strength and form): only the first is kept.
  const seen = new Set<string>();
  for (const r of [...brandRows, ...rows]) {
    const id = [r.generic_name, r.brand_name ?? "", r.strength ?? "", r.form].join("|").toLowerCase();
    if (seen.has(id)) warn("DUPLICATE_IDENTITY");
    else seen.add(id);
  }

  // Brand rows first (what a doctor searches for), generic-only rows after them.
  return { rows: [...brandRows, ...rows], problems, warnings };
}
