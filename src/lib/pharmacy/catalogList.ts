// Data layer + pure helpers for the Pharmacy Catalog list page.
//
// Reads go through the pharmacy_catalog_v view (migration 20261203180000): it carries the current
// GST rate, sellable stock and low-stock flag per item, so search / filter / sort / paging all run
// in the database and a 10,000-item catalog stays fast. Writes go through the existing Module 1
// RPCs (upsert_pharmacy_item, set_pharmacy_gst_rate) plus set_pharmacy_gst_rate_bulk.
import { supabase } from "@/integrations/supabase/client";
import {
  GST_SLABS,
  PHARMACY_FORMS,
  SCHEDULE_CLASSES,
  PHARMACY_UNITS,
  validatePharmacyItemInput,
  type PharmacyForm,
  type PharmacyScheduleClass,
  type PharmacyUnit,
} from "@/lib/pharmacy/catalog";
import { istDateString } from "@/lib/pharmacy/inventory";

export const CATALOG_PAGE_SIZE = 50;
/** Largest selection one bulk action may carry; matches the cap inside set_pharmacy_gst_rate_bulk. */
export const BULK_LIMIT = 1000;

export interface CatalogRow {
  id: string;
  name: string;
  generic_name: string | null;
  brand_name: string | null;
  strength: string | null;
  form: PharmacyForm;
  hsn_code: string | null;
  manufacturer: string | null;
  schedule_class: PharmacyScheduleClass;
  unit_of_measure: PharmacyUnit;
  pack_size: number;
  reorder_level: number;
  reorder_qty: number;
  shelf_location: string | null;
  barcode: string | null;
  max_stock_level: number | null;
  is_active: boolean;
  created_at: string;
  gst_rate: number | null;
  gst_effective_from: string | null;
  stock_qty: number;
  is_low_stock: boolean;
}

export type CatalogStatusFilter = "active" | "inactive" | "all";

export interface CatalogFilters {
  search: string;
  form: PharmacyForm | "all";
  schedule: PharmacyScheduleClass | "all";
  status: CatalogStatusFilter;
  /** "missing" = active-or-not items that have no GST rate in force today. */
  gst: "all" | "missing";
  lowStockOnly: boolean;
  /** Only items with no barcode yet, so a clinic can fill them in progressively. */
  missingBarcode: boolean;
  sort: "name" | "newest";
}

export const DEFAULT_FILTERS: CatalogFilters = {
  search: "",
  form: "all",
  schedule: "all",
  status: "active",
  gst: "all",
  lowStockOnly: false,
  missingBarcode: false,
  sort: "name",
};

export const FORM_LABELS: Record<PharmacyForm, string> = {
  tablet: "Tablet", capsule: "Capsule", syrup: "Syrup", injection: "Injection",
  ointment: "Ointment", drops: "Drops", other: "Other",
};
export const SCHEDULE_LABELS: Record<PharmacyScheduleClass, string> = {
  none: "None", h: "Schedule H", h1: "Schedule H1", x: "Schedule X", ndps: "NDPS",
};
export const UNIT_LABELS: Record<PharmacyUnit, string> = {
  tablet: "Tablet", ml: "ml", strip: "Strip", unit: "Unit",
};

/**
 * Makes free text safe to put inside a PostgREST `or(...)` filter. Commas, parentheses, quotes and
 * backslashes would change the filter's structure, and % / _ are LIKE wildcards the user did not
 * mean, so they all become spaces. Whitespace is collapsed and the length capped.
 */
export function sanitizeSearch(term: string): string {
  return term
    .replace(/[,()"'\\%_*:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** dd/mm/yyyy from an ISO date (yyyy-mm-dd) without any timezone conversion. */
export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function gstLabel(rate: number | null): string {
  return rate === null || rate === undefined ? "Not set" : `${Number(rate)}%`;
}

// ---- reads ----------------------------------------------------------------------------------

/** The slice of the PostgREST filter builder these helpers use, so one function serves every query. */
interface Filterable {
  or(filters: string): Filterable;
  eq(column: string, value: string | boolean): Filterable;
  is(column: string, value: null): Filterable;
  order(column: string, options?: { ascending?: boolean }): Filterable;
}

export function applyCatalogFilters<Q>(query: Q, f: CatalogFilters): Q {
  let q = query as unknown as Filterable;
  const term = sanitizeSearch(f.search);
  if (term) {
    const like = `%${term}%`;
    q = q.or(
      ["name", "generic_name", "brand_name", "manufacturer", "hsn_code", "barcode"].map((c) => `${c}.ilike.${like}`).join(","),
    );
  }
  if (f.form !== "all") q = q.eq("form", f.form);
  if (f.schedule !== "all") q = q.eq("schedule_class", f.schedule);
  if (f.status !== "all") q = q.eq("is_active", f.status === "active");
  if (f.gst === "missing") q = q.is("gst_rate", null);
  if (f.lowStockOnly) q = q.eq("is_low_stock", true);
  if (f.missingBarcode) q = q.is("barcode", null);
  return q as unknown as Q;
}

function orderCatalog<Q>(query: Q, sort: CatalogFilters["sort"]): Q {
  const q = query as unknown as Filterable;
  const ordered =
    sort === "newest"
      ? q.order("created_at", { ascending: false })
      : q.order("name", { ascending: true });
  // id as a tiebreaker keeps page boundaries stable when names or timestamps repeat.
  return ordered.order("id", { ascending: true }) as unknown as Q;
}

export async function fetchCatalogPage(
  filters: CatalogFilters,
  page: number,
  pageSize: number = CATALOG_PAGE_SIZE,
): Promise<{ rows: CatalogRow[]; total: number }> {
  const from = Math.max(0, page) * pageSize;
  const base = supabase.from("pharmacy_catalog_v").select("*", { count: "exact" });
  const filtered = orderCatalog(applyCatalogFilters(base, filters), filters.sort);
  const { data, error, count } = await filtered.range(from, from + pageSize - 1);
  if (error) throw new Error(error.message);
  return { rows: (data ?? []) as unknown as CatalogRow[], total: count ?? 0 };
}

/** Ids of every item matching the filters, capped, for "select all N matching". */
export async function fetchCatalogIds(
  filters: CatalogFilters,
  cap: number = BULK_LIMIT,
): Promise<{ ids: string[]; total: number }> {
  const base = supabase.from("pharmacy_catalog_v").select("id", { count: "exact" });
  const filtered = orderCatalog(applyCatalogFilters(base, filters), "name");
  const { data, error, count } = await filtered.limit(cap);
  if (error) throw new Error(error.message);
  return { ids: ((data ?? []) as unknown as { id: string }[]).map((r) => r.id), total: count ?? 0 };
}

export interface CatalogSummary {
  activeItems: number;
  /** Active items with no GST rate in force today: they cannot be sold. */
  gstMissing: number;
}

export async function fetchCatalogSummary(): Promise<CatalogSummary> {
  const active = supabase.from("pharmacy_catalog_v").select("id", { count: "exact", head: true }).eq("is_active", true);
  const missing = supabase
    .from("pharmacy_catalog_v")
    .select("id", { count: "exact", head: true })
    .eq("is_active", true)
    .is("gst_rate", null);
  const [a, m] = await Promise.all([active, missing]);
  if (a.error) throw new Error(a.error.message);
  if (m.error) throw new Error(m.error.message);
  return { activeItems: a.count ?? 0, gstMissing: m.count ?? 0 };
}

// ---- add / edit form ------------------------------------------------------------------------

export interface CatalogForm {
  name: string;
  genericName: string;
  brandName: string;
  strength: string;
  form: PharmacyForm;
  manufacturer: string;
  hsnCode: string;
  scheduleClass: PharmacyScheduleClass;
  unitOfMeasure: PharmacyUnit;
  packSize: string;
  reorderLevel: string;
  reorderQty: string;
  /** Optional ceiling used to suggest how much to order. Blank = none. */
  maxStockLevel: string;
  barcode: string;
  shelfLocation: string;
  /** "" = leave unchanged (edit) / not set yet (new). Otherwise one of the GST slabs. */
  gstRate: "" | `${(typeof GST_SLABS)[number]}`;
  gstEffectiveFrom: string; // yyyy-mm-dd
}

export type CatalogFormErrors = Partial<Record<keyof CatalogForm, string>>;

export function emptyCatalogForm(today: string = istDateString()): CatalogForm {
  return {
    name: "", genericName: "", brandName: "", strength: "", form: "tablet", manufacturer: "", hsnCode: "",
    scheduleClass: "none", unitOfMeasure: "strip", packSize: "10", reorderLevel: "0", reorderQty: "0",
    maxStockLevel: "", barcode: "", shelfLocation: "", gstRate: "", gstEffectiveFrom: today,
  };
}

export function rowToForm(row: CatalogRow, today: string = istDateString()): CatalogForm {
  return {
    name: row.name,
    genericName: row.generic_name ?? "",
    brandName: row.brand_name ?? "",
    strength: row.strength ?? "",
    form: row.form,
    manufacturer: row.manufacturer ?? "",
    hsnCode: row.hsn_code ?? "",
    scheduleClass: row.schedule_class,
    unitOfMeasure: row.unit_of_measure,
    packSize: String(Number(row.pack_size)),
    reorderLevel: String(Number(row.reorder_level)),
    reorderQty: String(Number(row.reorder_qty)),
    maxStockLevel: row.max_stock_level === null || row.max_stock_level === undefined ? "" : String(Number(row.max_stock_level)),
    barcode: row.barcode ?? "",
    shelfLocation: row.shelf_location ?? "",
    gstRate: "",
    gstEffectiveFrom: today,
  };
}

const MAX_TEXT = 200;
const MAX_NAME = 120;
const TEXT_FIELDS: { key: keyof CatalogForm; label: string }[] = [
  { key: "genericName", label: "Generic name" },
  { key: "brandName", label: "Brand name" },
  { key: "strength", label: "Strength" },
  { key: "manufacturer", label: "Manufacturer" },
  { key: "shelfLocation", label: "Shelf location" },
];

/** Same rule as the database: 4-64 characters of letters, digits, dot, slash and hyphen. */
export const BARCODE_RE = /^[A-Za-z0-9./-]{4,64}$/;

const toNumber = (s: string): number => (s.trim() === "" ? NaN : Number(s));

/** Per-field messages for the dialog. Empty object = valid. The database re-checks everything. */
export function validateCatalogForm(f: CatalogForm): CatalogFormErrors {
  const errors: CatalogFormErrors = {};
  const name = f.name.trim();
  if (name === "") errors.name = "Enter the medicine name.";
  else if (name.length > MAX_NAME) errors.name = `Name can be at most ${MAX_NAME} characters.`;

  for (const { key, label } of TEXT_FIELDS) {
    if (String(f[key]).trim().length > MAX_TEXT) errors[key] = `${label} can be at most ${MAX_TEXT} characters.`;
  }
  if (f.hsnCode.trim() !== "" && !/^\d{4,8}$/.test(f.hsnCode.trim())) {
    errors.hsnCode = "HSN code must be 4 to 8 digits.";
  }

  const packSize = toNumber(f.packSize);
  const reorderLevel = f.reorderLevel.trim() === "" ? 0 : toNumber(f.reorderLevel);
  const reorderQty = f.reorderQty.trim() === "" ? 0 : toNumber(f.reorderQty);
  if (!Number.isFinite(packSize) || packSize <= 0) errors.packSize = "Pack size must be a number above 0.";
  if (!Number.isFinite(reorderLevel) || reorderLevel < 0) errors.reorderLevel = "Reorder level cannot be negative.";
  if (!Number.isFinite(reorderQty) || reorderQty < 0) errors.reorderQty = "Reorder quantity cannot be negative.";

  if (f.maxStockLevel.trim() !== "") {
    const max = toNumber(f.maxStockLevel);
    if (!Number.isFinite(max) || max < 0) errors.maxStockLevel = "Maximum stock cannot be negative.";
    else if (max > 0 && Number.isFinite(reorderLevel) && max < reorderLevel) {
      errors.maxStockLevel = "Maximum stock cannot be below the reorder level.";
    }
  }
  const barcode = f.barcode.trim();
  if (barcode !== "" && !BARCODE_RE.test(barcode)) {
    errors.barcode = "Barcode must be 4 to 64 characters: letters, digits, . / or -.";
  }

  // Same enum checks as the database, so a tampered select cannot reach the RPC.
  const codes = validatePharmacyItemInput({
    name, form: f.form, scheduleClass: f.scheduleClass, unitOfMeasure: f.unitOfMeasure,
    packSize: Number.isFinite(packSize) ? packSize : 0,
    reorderLevel: Number.isFinite(reorderLevel) ? reorderLevel : 0,
    reorderQty: Number.isFinite(reorderQty) ? reorderQty : 0,
  });
  if (codes.includes("FORM_INVALID")) errors.form = "Choose a form.";
  if (codes.includes("SCHEDULE_CLASS_INVALID")) errors.scheduleClass = "Choose a schedule class.";
  if (codes.includes("UNIT_INVALID")) errors.unitOfMeasure = "Choose a unit.";

  if (f.gstRate !== "") {
    if (!(GST_SLABS as readonly number[]).includes(Number(f.gstRate))) errors.gstRate = "Choose a GST slab.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.gstEffectiveFrom)) errors.gstEffectiveFrom = "Pick the date the rate starts.";
  }
  return errors;
}

const blankToNull = (s: string): string | null => (s.trim() === "" ? null : s.trim());

/** Arguments for upsert_pharmacy_item. Blank optional text becomes NULL, never an empty string. */
export function toUpsertArgs(f: CatalogForm, id: string | null): Record<string, unknown> {
  return {
    _id: id,
    _name: f.name.trim(),
    _generic_name: blankToNull(f.genericName),
    _brand_name: blankToNull(f.brandName),
    _strength: blankToNull(f.strength),
    _form: f.form,
    _hsn_code: blankToNull(f.hsnCode),
    _manufacturer: blankToNull(f.manufacturer),
    _schedule_class: f.scheduleClass,
    _unit_of_measure: f.unitOfMeasure,
    _pack_size: toNumber(f.packSize),
    _reorder_level: f.reorderLevel.trim() === "" ? 0 : toNumber(f.reorderLevel),
    _reorder_qty: f.reorderQty.trim() === "" ? 0 : toNumber(f.reorderQty),
    _shelf_location: blankToNull(f.shelfLocation),
    // NULL would mean "keep what is stored", so an emptied field sends '' (barcode) / 0 (max) to clear it.
    _barcode: f.barcode.trim(),
    _max_stock_level: f.maxStockLevel.trim() === "" ? 0 : toNumber(f.maxStockLevel),
  };
}

// ---- writes ---------------------------------------------------------------------------------

// The RPC arguments here include NULLs, which the generated types do not allow, so the call goes
// through an untyped wrapper (same approach as src/lib/pharmacy/dispensing.ts).
type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;
const callRpc: UntypedRpc = (fn, args) => (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);

const ERROR_MESSAGES: Record<string, string> = {
  NAME_REQUIRED: "Enter the medicine name.",
  PACK_SIZE_INVALID: "Pack size must be a number above 0.",
  DUPLICATE_ITEM: "You already have this medicine (same name, strength, form and manufacturer).",
  ITEM_NOT_FOUND: "That medicine no longer exists. Refresh the page.",
  RATE_INVALID: "Choose one of the GST slabs: 0, 5, 12, 18 or 28%.",
  EFFECTIVE_FROM_REQUIRED: "Pick the date the GST rate starts.",
  EFFECTIVE_FROM_NOT_AFTER_CURRENT:
    "A GST rate already starts on or after that date. Pick a later date, because past rates are never rewritten.",
  BARCODE_IN_USE: "Another medicine already uses this barcode.",
  BARCODE_INVALID: "Barcode must be 4 to 64 characters: letters, digits, . / or -.",
  MAX_BELOW_REORDER: "Maximum stock cannot be below the reorder level.",
  MAX_INVALID: "Maximum stock must be a number, 0 or more.",
  NO_ITEMS: "Select at least one medicine.",
  TOO_MANY_ITEMS: `You can change at most ${BULK_LIMIT} medicines at once.`,
  PERMISSION_DENIED: "You do not have permission to change the catalog.",
  NOT_AUTHENTICATED: "Please sign in again.",
};

export function catalogErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  for (const code of Object.keys(ERROR_MESSAGES)) if (raw.includes(code)) return ERROR_MESSAGES[code];
  if (/row-level security|permission denied/i.test(raw)) return ERROR_MESSAGES.PERMISSION_DENIED;
  return "Something went wrong. Please try again.";
}

export interface SaveResult {
  id: string;
  /** Set when the medicine was saved but its GST rate could not be. */
  gstError: string | null;
}

/**
 * Creates or updates a medicine and, when a rate was chosen that differs from the one in force,
 * sets it. The two steps are separate transactions, so a failed rate leaves the saved medicine in
 * place and reports the rate problem instead of losing the user's edits.
 */
export async function saveCatalogItem(
  form: CatalogForm,
  existing: Pick<CatalogRow, "id" | "gst_rate"> | null,
): Promise<SaveResult> {
  const { data, error } = await callRpc("upsert_pharmacy_item", toUpsertArgs(form, existing?.id ?? null));
  if (error) throw new Error(error.message);
  const id = data as string;

  const wantsRate = form.gstRate !== "" && (existing === null || Number(form.gstRate) !== existing.gst_rate);
  if (!wantsRate) return { id, gstError: null };
  const rate = await callRpc("set_pharmacy_gst_rate", {
    _item_id: id,
    _rate_percent: Number(form.gstRate),
    _effective_from: form.gstEffectiveFrom,
  });
  return { id, gstError: rate.error ? catalogErrorMessage(new Error(rate.error.message)) : null };
}

/** Returns how many items actually changed (items already at this rate are skipped). */
export async function setGstRateBulk(itemIds: string[], ratePercent: number, effectiveFrom: string): Promise<number> {
  const { data, error } = await callRpc("set_pharmacy_gst_rate_bulk", {
    _item_ids: itemIds,
    _rate_percent: ratePercent,
    _effective_from: effectiveFrom,
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/** Deactivating hides a medicine from selling and ordering; its history stays. Never deletes. */
export async function setItemsActive(itemIds: string[], active: boolean): Promise<void> {
  const { error } = await supabase.from("pharmacy_items").update({ is_active: active }).in("id", itemIds);
  if (error) throw new Error(error.message);
}

export { GST_SLABS, PHARMACY_FORMS, SCHEDULE_CLASSES, PHARMACY_UNITS };
