// Pure logic for "verified migration" from Marg / Busy / Tally: control totals computed from the
// import file, the user's own old-software figures, the post-import reconciliation, the parallel-run
// diff against Doctylia's live stock and the switch-over checklist. No network, no React: the data
// layer is migrationData.ts and the UI lives in src/components/admin/pharmacy/migration/.
import { csvCell } from "@/lib/csv";
import { pharmacyItemKey, type ImportRow } from "@/lib/pharmacyCsv";

// ---- normalisation / matching keys -----------------------------------------------------------

const normText = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
/** Batch numbers are compared ignoring case and stray spaces ("ab 12" = "AB12" is NOT assumed, only "AB  12" = "AB 12"). */
export const normBatch = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/\s+/g, " ").trim();

/**
 * Item identity for comparing two stock lists: the importer's key (name + strength + form) without
 * the manufacturer, because the live batch view does not carry it and old exports often omit it.
 */
export function itemMatchKey(name: string, strength: string | null | undefined, form: string | null | undefined): string {
  return pharmacyItemKey(normText(name), normText(strength), normText(form) || "other", null);
}

/** Second-pass key when forms were inferred differently: letters and digits of name + strength only. */
const looseKey = (name: string, strength: string | null | undefined) =>
  `${name} ${strength ?? ""}`.toLowerCase().replace(/[^a-z0-9]/g, "");

const EPS = 0.0005;
const round2 = (n: number) => Math.round(n * 100) / 100;
const sameQty = (a: number, b: number) => Math.abs(a - b) < EPS;

// ---- what the importer will actually keep ----------------------------------------------------

export interface ExpectedBatch {
  /** Importer identity (with manufacturer). */
  itemKey: string;
  /** Comparison identity (without manufacturer), same as itemMatchKey. */
  matchKey: string;
  name: string;
  batchNumber: string;
  expiryDate: string;
  qty: number;
  mrp: number;
  cost: number;
  costAssumed: boolean;
}

/**
 * Mirrors import_pharmacy_catalog: rows are grouped by item key; the first row of a group is the
 * item (and its own batch when it has stock); later rows of the same item add a batch only when
 * they have stock and a batch number that differs from the others. A repeat of an item + batch is
 * skipped, so its quantity is NOT imported.
 */
export function expectedImport(rows: ImportRow[]): { batches: ExpectedBatch[]; items: number; repeatedRows: number; repeatedQty: number } {
  const groups = new Map<string, ImportRow[]>();
  for (const r of rows) {
    const k = pharmacyItemKey(r.name, r.strength, r.form, r.manufacturer);
    const g = groups.get(k);
    if (g) g.push(r); else groups.set(k, [r]);
  }
  const batches: ExpectedBatch[] = [];
  let repeatedRows = 0;
  let repeatedQty = 0;
  for (const [itemKey, g] of groups) {
    const seen = new Set<string>();
    g.forEach((r) => {
      const stock = r.openingStockQty > 0 && !!r.batchNumber;
      if (!stock) return;
      const bk = normBatch(r.batchNumber);
      // The server compares the exact trimmed batch number; normBatch is only a little looser (case),
      // so a case-only difference is reported as a repeat here but would be imported there. Rare, and
      // the post-import reconciliation shows the true outcome.
      if (seen.has(bk)) { repeatedRows += 1; repeatedQty += r.openingStockQty; return; }
      seen.add(bk);
      batches.push({
        itemKey, matchKey: itemMatchKey(r.name, r.strength, r.form), name: r.name,
        batchNumber: r.batchNumber as string, expiryDate: r.expiryDate as string, qty: r.openingStockQty,
        mrp: r.mrp ?? 0, cost: r.costPrice ?? r.mrp ?? 0, costAssumed: r.costPrice === null,
      });
    });
  }
  return { batches, items: groups.size, repeatedRows, repeatedQty };
}

// ---- control totals --------------------------------------------------------------------------

export interface ControlTotals {
  /** Rows in the file that passed validation (problem rows are not counted anywhere here). */
  itemRows: number;
  distinctItems: number;
  /** Distinct item + batch pairs that hold stock. */
  batches: number;
  totalQty: number;
  valueMrp: number;
  /** Quantity x cost; where the file has no cost the MRP is used (see costAssumedRows). */
  valueCost: number;
  /** Stock rows with no cost price in the file, so their cost value is the MRP value. */
  costAssumedRows: number;
  stockRows: number;
  /** What the import will really keep: repeats of an item + batch are dropped by the database. */
  repeatedRows: number;
  repeatedQty: number;
  importable: { items: number; batches: number; qty: number; valueMrp: number; valueCost: number };
}

export function computeControlTotals(rows: ImportRow[]): ControlTotals {
  const items = new Set<string>();
  const batchKeys = new Set<string>();
  let totalQty = 0, valueMrp = 0, valueCost = 0, costAssumedRows = 0, stockRows = 0;
  for (const r of rows) {
    items.add(pharmacyItemKey(r.name, r.strength, r.form, r.manufacturer));
    if (!(r.openingStockQty > 0)) continue;
    stockRows += 1;
    totalQty += r.openingStockQty;
    valueMrp += r.openingStockQty * (r.mrp ?? 0);
    valueCost += r.openingStockQty * (r.costPrice ?? r.mrp ?? 0);
    if (r.costPrice === null) costAssumedRows += 1;
    batchKeys.add(`${pharmacyItemKey(r.name, r.strength, r.form, r.manufacturer)}#${normBatch(r.batchNumber)}`);
  }
  const exp = expectedImport(rows);
  return {
    itemRows: rows.length,
    distinctItems: items.size,
    batches: batchKeys.size,
    totalQty,
    valueMrp: round2(valueMrp),
    valueCost: round2(valueCost),
    costAssumedRows,
    stockRows,
    repeatedRows: exp.repeatedRows,
    repeatedQty: exp.repeatedQty,
    importable: {
      items: exp.items,
      batches: exp.batches.length,
      qty: exp.batches.reduce((s, b) => s + b.qty, 0),
      valueMrp: round2(exp.batches.reduce((s, b) => s + b.qty * b.mrp, 0)),
      valueCost: round2(exp.batches.reduce((s, b) => s + b.qty * b.cost, 0)),
    },
  };
}

// ---- figures typed from the old software -----------------------------------------------------

export type OldFigureKey = "items" | "qty" | "value";
export type ValueBasis = "cost" | "mrp";

/** "1,23,456.50", "Rs. 1500", "₹ 99" -> number; blank -> null (not entered); anything else -> NaN. */
export function parseFigure(raw: string): number | null {
  const v = raw.replace(/[,\s₹]|rs\.?/gi, "");
  if (v === "") return null;
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
}

export interface FigureCheck {
  key: OldFigureKey;
  label: string;
  fileValue: number;
  oldValue: number;
  diff: number;
  status: "match" | "mismatch";
}

/** Counts must match exactly; money may differ by up to Rs 1 or 0.1%. */
export function valuesMatch(key: OldFigureKey, fileValue: number, oldValue: number): boolean {
  const d = Math.abs(fileValue - oldValue);
  if (key === "value") return d <= 1 || d <= Math.abs(oldValue) * 0.001;
  return d < EPS;
}

export function compareFigures(
  totals: ControlTotals,
  old: Partial<Record<OldFigureKey, number | null>>,
  basis: ValueBasis,
): FigureCheck[] {
  const out: FigureCheck[] = [];
  const add = (key: OldFigureKey, label: string, fileValue: number) => {
    const o = old[key];
    if (o === null || o === undefined || !Number.isFinite(o)) return;
    out.push({
      key, label, fileValue, oldValue: o, diff: round2(fileValue - o),
      status: valuesMatch(key, fileValue, o) ? "match" : "mismatch",
    });
  };
  add("items", "Item count", totals.distinctItems);
  add("qty", "Total quantity", totals.totalQty);
  add("value", basis === "cost" ? "Stock value at cost" : "Stock value at MRP", basis === "cost" ? totals.valueCost : totals.valueMrp);
  return out;
}

// ---- post-import reconciliation --------------------------------------------------------------

/** The columns of pharmacy_batches_v the tools need. */
export interface DbBatch {
  id: string;
  item_name: string;
  strength: string | null;
  form: string | null;
  batch_number: string;
  expiry_date: string;
  mrp: number;
  stock_qty: number;
}

export interface ReconcileLine {
  label: string;
  file: number;
  database: number;
  money: boolean;
  match: boolean;
}

export interface Reconciliation {
  lines: ReconcileLine[];
  /** Stock batches in the file whose item already existed (the database skips the whole item). */
  skippedExistingBatches: number;
  skippedExistingQty: number;
  /** Rows dropped because the same item + batch appeared earlier in the file. */
  repeatedRows: number;
  repeatedQty: number;
  /** True when every imported batch is in the database with the expected quantity and nothing was left out. */
  allReconciled: boolean;
  /** Imported batches whose database quantity differs from the file (should never happen). */
  quantityMismatches: number;
}

/**
 * Compares the file with what is now in the database, counting only batches created by this import
 * (ids that were not there before it). `before` is the set of batch ids that existed before.
 */
export function reconcileImport(rows: ImportRow[], now: DbBatch[], before: ReadonlySet<string>): Reconciliation {
  const totals = computeControlTotals(rows);
  const exp = expectedImport(rows);
  const fresh = new Map<string, DbBatch>();
  for (const b of now) {
    if (before.has(b.id) || !(b.stock_qty > 0)) continue;
    fresh.set(`${itemMatchKey(b.item_name, b.strength, b.form)}#${normBatch(b.batch_number)}`, b);
  }
  const foundItems = new Set<string>();
  let foundQty = 0, foundMrp = 0, found = 0, mismatches = 0, skippedBatches = 0, skippedQty = 0;
  for (const e of exp.batches) {
    const hit = fresh.get(`${e.matchKey}#${normBatch(e.batchNumber)}`);
    if (!hit) { skippedBatches += 1; skippedQty += e.qty; continue; }
    found += 1;
    foundItems.add(e.matchKey);
    foundQty += Number(hit.stock_qty);
    foundMrp += Number(hit.stock_qty) * Number(hit.mrp);
    if (!sameQty(Number(hit.stock_qty), e.qty)) mismatches += 1;
  }
  const fileStockItems = new Set(rows.filter((r) => r.openingStockQty > 0).map((r) => pharmacyItemKey(r.name, r.strength, r.form, r.manufacturer))).size;
  const lines: ReconcileLine[] = [
    { label: "Items with stock", file: fileStockItems, database: foundItems.size, money: false, match: fileStockItems === foundItems.size },
    { label: "Batches", file: totals.batches, database: found, money: false, match: totals.batches === found },
    { label: "Total quantity", file: totals.totalQty, database: foundQty, money: false, match: sameQty(totals.totalQty, foundQty) },
    { label: "Stock value at MRP", file: totals.valueMrp, database: round2(foundMrp), money: true, match: valuesMatch("value", totals.valueMrp, foundMrp) },
  ];
  return {
    lines,
    skippedExistingBatches: skippedBatches,
    skippedExistingQty: skippedQty,
    repeatedRows: exp.repeatedRows,
    repeatedQty: exp.repeatedQty,
    quantityMismatches: mismatches,
    allReconciled: lines.every((l) => l.match) && mismatches === 0,
  };
}

// ---- parallel-run diff -----------------------------------------------------------------------

export type DiffKind = "item_missing" | "item_only" | "batch_qty" | "batch_missing" | "batch_only" | "expiry";

export const DIFF_LABELS: Record<DiffKind, string> = {
  item_missing: "Item missing in Doctylia",
  item_only: "Item only in Doctylia",
  batch_qty: "Quantity differs",
  batch_missing: "Batch missing in Doctylia",
  batch_only: "Batch only in Doctylia",
  expiry: "Expiry differs",
};

export interface DiffRow {
  kind: DiffKind;
  item: string;
  strength: string | null;
  form: string;
  batch: string | null;
  oldQty: number | null;
  dbQty: number | null;
  diff: number | null;
  oldExpiry: string | null;
  dbExpiry: string | null;
}

export interface DiffSummary {
  oldItems: number;
  dbItems: number;
  matchedItems: number;
  /** Items paired only by name + strength because their forms were written differently. */
  looseMatched: number;
  itemsMissing: number;
  itemsOnly: number;
  batchQtyDiffs: number;
  batchesMissing: number;
  batchesOnly: number;
  expiryMismatches: number;
  matchedBatches: number;
  oldTotalQty: number;
  dbTotalQty: number;
  /** Everything that changes a quantity: the figure the switch-over checklist looks at. */
  qtyDifferenceCount: number;
}

export interface StockDiff { rows: DiffRow[]; summary: DiffSummary }

interface Agg {
  name: string;
  strength: string | null;
  form: string;
  qty: number;
  batches: Map<string, { batch: string; qty: number; expiry: string | null }>;
}

function addTo(map: Map<string, Agg>, key: string, name: string, strength: string | null, form: string, batch: string, qty: number, expiry: string | null) {
  let a = map.get(key);
  if (!a) { a = { name, strength, form, qty: 0, batches: new Map() }; map.set(key, a); }
  a.qty += qty;
  const bk = normBatch(batch);
  const b = a.batches.get(bk);
  if (b) b.qty += qty; else a.batches.set(bk, { batch: batch.trim(), qty, expiry });
}

/** Compares the old software's closing stock (parsed rows) with Doctylia's live batches. */
export function diffStock(oldRows: ImportRow[], dbBatches: DbBatch[]): StockDiff {
  const oldMap = new Map<string, Agg>();
  for (const r of oldRows) {
    if (!(r.openingStockQty > 0) || !r.batchNumber) continue;
    addTo(oldMap, itemMatchKey(r.name, r.strength, r.form), r.name, r.strength, r.form, r.batchNumber, r.openingStockQty, r.expiryDate);
  }
  const dbMap = new Map<string, Agg>();
  for (const b of dbBatches) {
    if (!(Number(b.stock_qty) > 0)) continue;
    addTo(dbMap, itemMatchKey(b.item_name, b.strength, b.form), b.item_name, b.strength, b.form ?? "other", b.batch_number, Number(b.stock_qty), b.expiry_date);
  }

  // Pair items: exact key first, then name + strength where each side has exactly one candidate.
  const pairs: [Agg | null, Agg | null][] = [];
  const unmatchedOld = new Map<string, Agg>();
  let matchedItems = 0;
  for (const [k, o] of oldMap) {
    const d = dbMap.get(k);
    if (d) { pairs.push([o, d]); matchedItems += 1; dbMap.delete(k); } else unmatchedOld.set(k, o);
  }
  const loose = (m: Map<string, Agg>) => {
    const out = new Map<string, Agg[]>();
    for (const a of m.values()) {
      const lk = looseKey(a.name, a.strength);
      out.set(lk, [...(out.get(lk) ?? []), a]);
    }
    return out;
  };
  const lo = loose(unmatchedOld), ld = loose(dbMap);
  let looseMatched = 0;
  const pairedOld = new Set<Agg>(), pairedDb = new Set<Agg>();
  for (const [lk, os] of lo) {
    const ds = ld.get(lk);
    if (os.length === 1 && ds && ds.length === 1) {
      pairs.push([os[0], ds[0]]); pairedOld.add(os[0]); pairedDb.add(ds[0]); looseMatched += 1; matchedItems += 1;
    }
  }
  for (const o of unmatchedOld.values()) if (!pairedOld.has(o)) pairs.push([o, null]);
  for (const d of dbMap.values()) if (!pairedDb.has(d)) pairs.push([null, d]);

  const rows: DiffRow[] = [];
  const base = (a: Agg) => ({ item: a.name, strength: a.strength, form: a.form });
  let matchedBatches = 0, qtyDiffs = 0, missing = 0, only = 0, expiry = 0, itemsMissing = 0, itemsOnly = 0;
  for (const [o, d] of pairs) {
    if (o && !d) {
      itemsMissing += 1;
      rows.push({ kind: "item_missing", ...base(o), batch: null, oldQty: o.qty, dbQty: null, diff: null, oldExpiry: null, dbExpiry: null });
    } else if (d && !o) {
      itemsOnly += 1;
      rows.push({ kind: "item_only", ...base(d), batch: null, oldQty: null, dbQty: d.qty, diff: null, oldExpiry: null, dbExpiry: null });
    } else if (o && d) {
      const keys = new Set([...o.batches.keys(), ...d.batches.keys()]);
      for (const bk of keys) {
        const ob = o.batches.get(bk), db = d.batches.get(bk);
        if (ob && !db) {
          missing += 1;
          rows.push({ kind: "batch_missing", ...base(o), batch: ob.batch, oldQty: ob.qty, dbQty: null, diff: null, oldExpiry: ob.expiry, dbExpiry: null });
        } else if (db && !ob) {
          only += 1;
          rows.push({ kind: "batch_only", ...base(d), batch: db.batch, oldQty: null, dbQty: db.qty, diff: null, oldExpiry: null, dbExpiry: db.expiry });
        } else if (ob && db) {
          if (!sameQty(ob.qty, db.qty)) {
            qtyDiffs += 1;
            rows.push({ kind: "batch_qty", ...base(o), batch: ob.batch, oldQty: ob.qty, dbQty: db.qty, diff: db.qty - ob.qty, oldExpiry: ob.expiry, dbExpiry: db.expiry });
          } else matchedBatches += 1;
          if (ob.expiry && db.expiry && ob.expiry !== db.expiry) {
            expiry += 1;
            rows.push({ kind: "expiry", ...base(o), batch: ob.batch, oldQty: ob.qty, dbQty: db.qty, diff: db.qty - ob.qty, oldExpiry: ob.expiry, dbExpiry: db.expiry });
          }
        }
      }
    }
  }
  const order: DiffKind[] = ["item_missing", "item_only", "batch_qty", "batch_missing", "batch_only", "expiry"];
  rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.item.localeCompare(b.item) || (a.batch ?? "").localeCompare(b.batch ?? ""));

  const sumQty = (m: Map<string, Agg>) => [...m.values()].reduce((s, a) => s + a.qty, 0);
  const oldTotalQty = sumQty(oldMap);
  // dbMap was consumed while pairing, so total from the batches directly.
  const dbTotalQty = dbBatches.reduce((s, b) => s + (Number(b.stock_qty) > 0 ? Number(b.stock_qty) : 0), 0);
  return {
    rows,
    summary: {
      oldItems: oldMap.size,
      dbItems: matchedItems + itemsOnly,
      matchedItems, looseMatched, itemsMissing, itemsOnly,
      batchQtyDiffs: qtyDiffs, batchesMissing: missing, batchesOnly: only, expiryMismatches: expiry, matchedBatches,
      oldTotalQty, dbTotalQty,
      qtyDifferenceCount: itemsMissing + itemsOnly + qtyDiffs + missing + only,
    },
  };
}

const fmtN = (n: number | null): number | "" => (n === null ? "" : round2(n)); // numbers stay numbers so a negative gap is not escaped as a formula

export function diffToCsv(rows: DiffRow[]): string {
  const head = ["Difference", "Item", "Strength", "Form", "Batch", "Old software qty", "Doctylia qty", "Doctylia minus old", "Old expiry", "Doctylia expiry"];
  const body = rows.map((r) =>
    [DIFF_LABELS[r.kind], r.item, r.strength ?? "", r.form, r.batch ?? "", fmtN(r.oldQty), fmtN(r.dbQty), fmtN(r.diff), r.oldExpiry ?? "", r.dbExpiry ?? ""]
      .map((c) => csvCell(c)).join(","));
  return [head.join(","), ...body].join("\r\n");
}

// ---- switch-over checklist -------------------------------------------------------------------

export interface ReadinessInput {
  /** Result of the last comparison made in this session; null when none was run. */
  comparison: { qtyDifferenceCount: number; expiryMismatches: number; at: Date } | null;
  /** Active medicines with no GST rate; null when it could not be read. */
  gstMissing: number | null;
  /** Licence details; `required` is false for a doctor dispensary. null when it could not be read. */
  licence: { required: boolean; number: string | null; expiry: string | null } | null;
  /** IST calendar day (YYYY-MM-DD), for the licence expiry check. */
  today: string;
}

export type CheckStatus = "pass" | "fail" | "unknown";
export interface ReadinessCheck { id: "comparison" | "gst" | "licence"; label: string; status: CheckStatus; detail: string }

export function evaluateReadiness(i: ReadinessInput): { checks: ReadinessCheck[]; allPass: boolean } {
  const checks: ReadinessCheck[] = [];
  if (!i.comparison) {
    checks.push({ id: "comparison", label: "Stock matches your old software", status: "fail", detail: "Run a comparison first." });
  } else if (i.comparison.qtyDifferenceCount === 0) {
    checks.push({
      id: "comparison", label: "Stock matches your old software", status: "pass",
      detail: i.comparison.expiryMismatches > 0
        ? `No quantity differences in the last comparison (${i.comparison.expiryMismatches} expiry dates differ, worth a look).`
        : "No quantity differences in the last comparison.",
    });
  } else {
    checks.push({
      id: "comparison", label: "Stock matches your old software", status: "fail",
      detail: `${i.comparison.qtyDifferenceCount} quantity difference${i.comparison.qtyDifferenceCount === 1 ? "" : "s"} in the last comparison.`,
    });
  }
  if (i.gstMissing === null) {
    checks.push({ id: "gst", label: "Every active medicine has a GST rate", status: "unknown", detail: "Could not check. Open the Catalog filters to see medicines without a rate." });
  } else if (i.gstMissing === 0) {
    checks.push({ id: "gst", label: "Every active medicine has a GST rate", status: "pass", detail: "All active medicines have a GST rate." });
  } else {
    checks.push({ id: "gst", label: "Every active medicine has a GST rate", status: "fail", detail: `${i.gstMissing} active medicine${i.gstMissing === 1 ? " has" : "s have"} no GST rate and cannot be sold.` });
  }
  if (i.licence === null) {
    checks.push({ id: "licence", label: "Pharmacy licence details saved", status: "unknown", detail: "Could not check your licence details." });
  } else if (!i.licence.required) {
    checks.push({ id: "licence", label: "Pharmacy licence details saved", status: "pass", detail: "Not required for a doctor dispensary." });
  } else if (!i.licence.number) {
    checks.push({ id: "licence", label: "Pharmacy licence details saved", status: "fail", detail: "No licence number saved yet (Pharmacy, then Compliance)." });
  } else if (i.licence.expiry && i.licence.expiry < i.today) {
    checks.push({ id: "licence", label: "Pharmacy licence details saved", status: "fail", detail: "The saved licence has expired." });
  } else {
    checks.push({ id: "licence", label: "Pharmacy licence details saved", status: "pass", detail: "Licence number saved." });
  }
  return { checks, allPass: checks.every((c) => c.status === "pass") };
}

// ---- display helpers -------------------------------------------------------------------------

export const formatRupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const formatCount = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
