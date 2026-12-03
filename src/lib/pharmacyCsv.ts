// CSV import for the Pharmacy Catalog page (drug catalog + opening batch stock, e.g. from a
// Marg / Busy / Tally export). Mirrors src/lib/patientCsv.ts: loose header matching, unknown
// columns ignored, every row validated here with the same rules the database re-checks.
import { csvCell } from "./csv";
import { cleanCell, parseCsvLines } from "./patientCsv";

export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export type ItemForm = "tablet" | "capsule" | "syrup" | "injection" | "ointment" | "drops" | "other";
export type ScheduleClass = "none" | "h" | "h1" | "x" | "ndps";
export type UnitOfMeasure = "tablet" | "ml" | "strip" | "unit";

export type ImportRow = {
  line: number;
  name: string;
  genericName: string | null;
  brandName: string | null;
  strength: string | null;
  form: ItemForm;
  manufacturer: string | null;
  hsnCode: string | null;
  scheduleClass: ScheduleClass;
  unitOfMeasure: UnitOfMeasure;
  packSize: number;
  /** True when the file has no Pack Size column, so 1 was assumed (not read from the file). */
  packSizeAssumed: boolean;
  batchNumber: string | null;
  expiryDate: string | null; // YYYY-MM-DD
  mrp: number | null;
  openingStockQty: number;
  costPrice: number | null;
  costPriceAssumed: boolean;
};

export type RowError = { line: number; name: string; messages: string[] };

type Field =
  | "name" | "genericName" | "brandName" | "strength" | "form" | "manufacturer" | "hsnCode"
  | "scheduleClass" | "unitOfMeasure" | "packSize" | "batchNumber" | "expiryDate" | "mrp"
  | "openingStockQty" | "costPrice";

// NOT verified against a customer's real Marg / Busy / Tally file (their help pages publish no
// column list, and Busy exports only the columns the chosen report shows). So the importer is
// deliberately tolerant instead: headers are matched loosely (case, spaces and punctuation
// ignored) against the vocabulary those products use for stock reports (Tally "Particulars",
// "Batch Name", "Closing Quantity"; Busy "Item Name", "Batch No.", "Exp. Date"; Marg "Product",
// "Pack", "Cl.Stock"), the header row may sit below title rows, a Form column is optional (it is
// inferred from the item name), pack strings like 10'S / 1x10 are read, and "Total" rows are skipped.
// Anything still not understood is shown to the user per row; nothing is guessed silently.
const HEADER_ALIASES: Record<string, Field> = {
  itemname: "name", name: "name", item: "name", medicinename: "name", drugname: "name", product: "name",
  productname: "name", itemdescription: "name", particulars: "name", description: "name", itemdesc: "name",
  materialname: "name",
  genericname: "genericName", generic: "genericName", salt: "genericName", composition: "genericName",
  brandname: "brandName", brand: "brandName",
  strength: "strength", dosage: "strength",
  form: "form", dosageform: "form", type: "form",
  manufacturer: "manufacturer", company: "manufacturer", mfg: "manufacturer", mfr: "manufacturer",
  manufacturedby: "manufacturer", mfgcompany: "manufacturer", mfrname: "manufacturer", mfgby: "manufacturer",
  companyname: "manufacturer", manufacturername: "manufacturer",
  hsncode: "hsnCode", hsn: "hsnCode", hsnsac: "hsnCode",
  scheduleclass: "scheduleClass", schedule: "scheduleClass",
  unitofmeasure: "unitOfMeasure", uom: "unitOfMeasure", unit: "unitOfMeasure", units: "unitOfMeasure",
  packsize: "packSize", pack: "packSize", packing: "packSize", unitspack: "packSize", unitsperpack: "packSize",
  packqty: "packSize", packagesize: "packSize", pk: "packSize",
  batchnumber: "batchNumber", batchno: "batchNumber", batch: "batchNumber", batchname: "batchNumber",
  batchnum: "batchNumber",
  expirydate: "expiryDate", expiry: "expiryDate", exp: "expiryDate", expdate: "expiryDate", expdt: "expiryDate",
  expirydt: "expiryDate", expiredate: "expiryDate", expirationdate: "expiryDate", expmonth: "expiryDate",
  mrp: "mrp", maxretailprice: "mrp", maximumretailprice: "mrp",
  openingstockqty: "openingStockQty", openingstock: "openingStockQty", stockqty: "openingStockQty",
  qty: "openingStockQty", quantity: "openingStockQty", closingstock: "openingStockQty", stock: "openingStockQty",
  balance: "openingStockQty", closingquantity: "openingStockQty", closingqty: "openingStockQty",
  clstock: "openingStockQty", clqty: "openingStockQty", closingbalance: "openingStockQty",
  currentstock: "openingStockQty", availablestock: "openingStockQty", availableqty: "openingStockQty",
  balqty: "openingStockQty", balancequantity: "openingStockQty", onhand: "openingStockQty",
  costprice: "costPrice", cost: "costPrice", purchaserate: "costPrice", prate: "costPrice", purchaseprice: "costPrice",
  costrate: "costPrice", landingcost: "costPrice", purchasecost: "costPrice", prrate: "costPrice",
};

const normaliseHeader = (h: string) => cleanCell(h).toLowerCase().replace(/[^a-z0-9]/g, "");

// Pack Size is NOT required: Busy-style per-unit exports have no pack concept at all. A file without
// a Pack Size column gets 1 for every item (flagged on the row and in the preview); a Pack Size
// column that exists must still hold a positive number on every row.
const REQUIRED: { field: Field; label: string }[] = [
  { field: "name", label: "Item Name" },
];

const FORMS: Record<string, ItemForm> = {
  tablet: "tablet", tablets: "tablet", tab: "tablet",
  capsule: "capsule", capsules: "capsule", cap: "capsule",
  syrup: "syrup", syp: "syrup",
  injection: "injection", inj: "injection",
  ointment: "ointment", oint: "ointment",
  drops: "drops", drop: "drops",
  other: "other",
  susp: "syrup", suspension: "syrup", liquid: "syrup",
  cream: "other", gel: "other", lotion: "other", powder: "other", spray: "other",
};

// ERP exports rarely have a Form column, so it is read from the item name (TAB / CAP / SYP / INJ ...),
// and falls back to Other. Matching whole words keeps "TABLET" and "TAB." working but not "STABLE".
const FORM_WORDS: [RegExp, ItemForm][] = [
  [/(^|[^a-z])(tab|tabs|tablet|tablets)([^a-z]|$)/i, "tablet"],
  [/(^|[^a-z])(cap|caps|capsule|capsules)([^a-z]|$)/i, "capsule"],
  [/(^|[^a-z])(syp|syrup|susp|suspension)([^a-z]|$)/i, "syrup"],
  [/(^|[^a-z])(inj|injection)([^a-z]|$)/i, "injection"],
  [/(^|[^a-z])(oint|ointment)([^a-z]|$)/i, "ointment"],
  [/(^|[^a-z])(drop|drops)([^a-z]|$)/i, "drops"],
];
export function inferForm(name: string): ItemForm {
  for (const [re, form] of FORM_WORDS) if (re.test(name)) return form;
  return "other";
}

// Pack strings as written by ERPs: 10, 10'S, 10S, 1x10, 1*15, 15 x 10, 60ML, 10 TAB. A multiplier
// means strips-of-N, so the LAST number is the sellable pack; otherwise the first number is.
export function parsePackSize(raw: string): number {
  const v = raw.replace(/,/g, "").trim();
  if (v === "") return NaN;
  const nums = v.match(/\d+(?:\.\d+)?/g);
  if (!nums) return NaN;
  const multi = /\d\s*[x*×]\s*\d/i.test(v);
  return Number(multi ? nums[nums.length - 1] : nums[0]);
}

const SCHEDULES: Record<string, ScheduleClass> = {
  "": "none", none: "none", h: "h", h1: "h1", x: "x", ndps: "ndps",
};

// Lenient on purpose: ERP exports use NOS / PCS / STRP / TABS etc. Anything unknown is a plain Unit.
const UNITS: Record<string, UnitOfMeasure> = {
  "": "unit", tablet: "tablet", tablets: "tablet", tab: "tablet", tabs: "tablet",
  ml: "ml", strip: "strip", strips: "strip", strp: "strip", unit: "unit", units: "unit",
  nos: "unit", no: "unit", pcs: "unit", pc: "unit", piece: "unit", pieces: "unit",
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (n: number) => String(n).padStart(2, "0");
const realDate = (y: number, m: number, d: number): string | null => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

// Expiry as written by Indian pharmacy software: DD/MM/YYYY (also - and .), YYYY-MM-DD,
// DD-Mon-YYYY (15-Mar-2027) and month-only MM/YYYY or MM/YY (Mar-2027 too), which means the
// last day of that month. Returns YYYY-MM-DD or null.
export function parseExpiry(raw: string): string | null {
  const v = raw.trim().replace(/^=/, "");
  // A date typed into Excel and saved as CSV without formatting arrives as a serial number.
  if (/^\d{5}$/.test(v)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Number(v) * 86400000);
    return realDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  // YYYY-MM (month only) -> last day of that month.
  const ym = v.match(/^(\d{4})[-/](\d{1,2})$/);
  if (ym) {
    const y = +ym[1], mo = +ym[2];
    if (mo < 1 || mo > 12) return null;
    return realDate(y, mo, new Date(Date.UTC(y, mo, 0)).getUTCDate());
  }
  let match = v.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (match) return realDate(+match[1], +match[2], +match[3]);
  match = v.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/);
  if (match) return realDate(+match[3], +match[2], +match[1]);
  match = v.match(/^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/. ,]+(\d{4})$/);
  if (match) {
    const m = MONTHS.indexOf(match[2].toLowerCase()) + 1;
    return m > 0 ? realDate(+match[3], m, +match[1]) : null;
  }
  // Month-only forms: pick the last day of the month.
  match = v.match(/^(\d{1,2})[-/. ](\d{4}|\d{2})$/);
  let month = 0;
  let year = 0;
  if (match) {
    month = +match[1];
    year = match[2].length === 2 ? 2000 + +match[2] : +match[2];
  } else if ((match = v.match(/^([A-Za-z]{3})[A-Za-z]*[-/. ,]+(\d{4}|\d{2})$/))) {
    month = MONTHS.indexOf(match[1].toLowerCase()) + 1;
    year = match[2].length === 2 ? 2000 + +match[2] : +match[2];
  }
  if (month < 1 || month > 12 || year === 0) return null;
  return realDate(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate());
}

// "1,250.50", "Rs. 40" and "₹40" read as numbers; anything else that is not a number is NaN.
const toNumber = (raw: string): number => {
  const cleaned = raw.replace(/[,\s₹]|rs\.?/gi, "");
  return cleaned === "" ? NaN : Number(cleaned);
};

const MAX_TEXT = 200;
const MAX_NAME = 120;

function validateRow(line: number, get: (f: Field) => string, hasPackColumn: boolean): { row?: ImportRow; error?: RowError } {
  const messages: string[] = [];
  const name = get("name").replace(/\s+/g, " ");
  if (name.length < 2 || name.length > MAX_NAME) messages.push(`Item Name must be 2 to ${MAX_NAME} characters.`);

  const formRaw = get("form").toLowerCase();
  // No Form cell (or no Form column): infer from the name. A value that IS present must be a known form.
  const form = formRaw === "" ? inferForm(name) : FORMS[formRaw];
  if (!form) messages.push("Form must be one of: Tablet, Capsule, Syrup, Injection, Ointment, Drops, Other.");

  const scheduleClass = SCHEDULES[get("scheduleClass").toLowerCase().replace(/^schedule\s+/, "")];
  if (scheduleClass === undefined) messages.push("Schedule Class must be blank, None, H, H1, X, or NDPS.");

  const unitOfMeasure = UNITS[get("unitOfMeasure").toLowerCase()] ?? "unit";

  const packSizeAssumed = !hasPackColumn;
  const packSizeRaw = get("packSize");
  const packSize = packSizeAssumed ? 1 : parsePackSize(packSizeRaw);
  if (!packSizeAssumed && (!packSizeRaw || !Number.isFinite(packSize) || packSize <= 0)) {
    messages.push("Pack Size must be a positive number.");
  }

  const qtyRaw = get("openingStockQty");
  const openingStockQty = qtyRaw ? toNumber(qtyRaw) : 0;
  if (qtyRaw && (!Number.isFinite(openingStockQty) || openingStockQty < 0)) {
    messages.push("Opening Stock Qty must be a non-negative number.");
  }

  const optional = (f: Field, label: string): string | null => {
    const v = get(f);
    if (v.length > MAX_TEXT) messages.push(`${label} must be at most ${MAX_TEXT} characters.`);
    return v || null;
  };
  const genericName = optional("genericName", "Generic Name");
  const brandName = optional("brandName", "Brand Name");
  const strength = optional("strength", "Strength");
  const manufacturer = optional("manufacturer", "Manufacturer");
  const hsnCode = optional("hsnCode", "HSN Code");

  let batchNumber: string | null = null;
  let expiryDate: string | null = null;
  let mrp: number | null = null;
  let costPrice: number | null = null;
  let costPriceAssumed = false;

  if (openingStockQty > 0) {
    batchNumber = get("batchNumber") || null;
    if (!batchNumber) messages.push("Batch Number is required when Opening Stock Qty is greater than 0.");
    else if (batchNumber.length > 50) messages.push("Batch Number must be at most 50 characters.");

    const expiryRaw = get("expiryDate");
    expiryDate = expiryRaw ? parseExpiry(expiryRaw) : null;
    if (!expiryDate) {
      messages.push("Expiry Date is required and must be a real date like 15/03/2027 when Opening Stock Qty is greater than 0.");
    } else if (expiryDate < "2000-01-01") {
      messages.push("Expiry Date is too far in the past.");
    }

    const mrpRaw = get("mrp");
    mrp = mrpRaw ? toNumber(mrpRaw) : null;
    if (mrp === null || !Number.isFinite(mrp) || mrp <= 0) {
      messages.push("MRP is required and must be a positive number when Opening Stock Qty is greater than 0.");
    }

    const costRaw = get("costPrice");
    if (costRaw) {
      costPrice = toNumber(costRaw);
      if (!Number.isFinite(costPrice) || costPrice < 0) messages.push("Cost Price must be a non-negative number.");
    } else {
      // Blank cell or missing column: the server defaults cost to MRP. Flagged in the summary.
      costPriceAssumed = true;
    }
  }

  if (messages.length > 0) return { error: { line, name: name || "(no name)", messages } };
  return {
    row: {
      line, name, genericName, brandName, strength,
      form: form as ItemForm,
      manufacturer, hsnCode,
      scheduleClass: scheduleClass as ScheduleClass,
      unitOfMeasure: unitOfMeasure as UnitOfMeasure,
      packSize, packSizeAssumed,
      batchNumber, expiryDate, mrp, openingStockQty, costPrice, costPriceAssumed,
    },
  };
}

export type ParsedPharmacyCsv = {
  rows: ImportRow[];
  errors: RowError[];
  fileError: string | null;
  /** Rows (that passed) whose pack size is the assumed 1 because the file has no Pack Size column. */
  packSizeAssumedCount?: number;
};

export const MAX_COMPARE_ROWS = 20000;
export const MAX_COMPARE_BYTES = 12 * 1024 * 1024;

/** `maxRows` is 1000 for an import; the parallel-run comparison reads a whole closing-stock report. */
export function parsePharmacyCsv(text: string, opts: { maxRows?: number } = {}): ParsedPharmacyCsv {
  const maxRows = opts.maxRows ?? MAX_IMPORT_ROWS;
  const fail = (fileError: string): ParsedPharmacyCsv => ({ rows: [], errors: [], fileError });
  const lines = parseCsvLines(text);
  if (lines.length === 0) return fail("The file is empty.");

  // Report exports start with title lines (company, "Stock as on ..."), so the header is the first of
  // the opening lines that names an item column plus at least one more known column; else line 1.
  const mapHeader = (cells: string[]) => {
    const map: Partial<Record<Field, number>> = {};
    cells.forEach((h, i) => {
      const field = HEADER_ALIASES[normaliseHeader(h)];
      if (field && map[field] === undefined) map[field] = i;
    });
    return map;
  };
  let headerAt = 0;
  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    const m = mapHeader(lines[i].cells);
    if (m.name !== undefined && Object.keys(m).length >= 2) { headerAt = i; break; }
  }
  const columnOf = mapHeader(lines[headerAt].cells);
  const missing = REQUIRED.filter((r) => columnOf[r.field] === undefined).map((r) => r.label);
  if (missing.length > 0) return fail(`Missing required column(s): ${missing.join(", ")}`);

  const data = lines.slice(headerAt + 1);
  if (data.length === 0) return fail("The file has no item rows below the header.");
  if (data.length > maxRows) {
    return fail(`A file can have at most ${maxRows} items (this one has ${data.length}).`);
  }

  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  for (const { line, cells } of data) {
    const get = (f: Field) => {
      const idx = columnOf[f];
      return idx === undefined ? "" : cleanCell(cells[idx] ?? "");
    };
    // Report footers ("Grand Total", "Total") are not items.
    if (/^(grand\s*|sub\s*)?total(s)?\b/i.test(get("name"))) continue;
    const { row, error } = validateRow(line, get, columnOf.packSize !== undefined);
    if (row) rows.push(row);
    if (error) errors.push(error);
  }
  return { rows, errors, fileError: null, packSizeAssumedCount: rows.filter((r) => r.packSizeAssumed).length };
}

// Same identity as the database unique index uq_pharmacy_items_doctor_name (values trimmed).
export function pharmacyItemKey(name: string, strength: string | null, form: string, manufacturer: string | null): string {
  return `${name.trim().toLowerCase()}|${(strength ?? "").trim()}|${form}|${(manufacturer ?? "").trim()}`;
}

const toCsv = (headers: readonly string[], rows: string[][]) =>
  "﻿" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

const TEMPLATE_HEADERS = [
  "Item Name", "Generic Name", "Strength", "Form", "Manufacturer", "HSN Code", "Schedule Class",
  "Unit of Measure", "Pack Size", "Batch Number", "Expiry Date", "MRP", "Opening Stock Qty", "Cost Price",
] as const;

export function pharmacyImportTemplate(): string {
  return toCsv(TEMPLATE_HEADERS, [
    [csvCell("Paracetamol 500"), csvCell("Paracetamol"), csvCell("500mg"), "Tablet", csvCell("Cipla"), csvCell("30049099"),
      "None", "Tablet", "10", csvCell("B2024001"), "15/03/2027", "50", "200", "35"],
    [csvCell("Amoxicillin 250"), csvCell("Amoxicillin"), csvCell("250mg"), "Capsule", csvCell("Sun Pharma"), csvCell("30041020"),
      "H1", "Strip", "10", "", "", "", "0", ""],
  ]);
}
