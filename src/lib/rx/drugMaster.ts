// Typed wrappers for the e-prescribing drug master RPCs. types.ts lags new RPCs, so the calls are
// cast the way src/lib/pharmacy/rxStock.ts does it. The RPCs return EMPTY sets (never errors) for
// strangers, staff without access and clinics without e-prescribing, so empty means "show nothing".
// Optional arguments are always sent as explicit values, never undefined.
import { supabase } from "@/integrations/supabase/client";
import type { DrugPatch } from "./drugLink";
import type { MedicineUnit } from "@/lib/prescriptionMedicines";

export interface DrugRow {
  id: string;
  genericName: string;
  brandName: string | null;
  composition: string | null;
  strength: string | null;
  form: string | null;
  scheduleClass: string | null;
  verified: boolean;
  therapeuticClass: string | null;
  isNlem: boolean;
}

export interface PharmacyItemMaster { itemId: string; masterDrugId: string | null; genericName: string | null }
export interface DrugStockRow { drugId: string; itemId: string; name: string; sellableQty: number }

type UntypedRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const callRpc: UntypedRpc = (fn, args) => (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);

const rows = (data: unknown): Record<string, unknown>[] => (Array.isArray(data) ? (data as Record<string, unknown>[]) : []);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function toDrug(r: Record<string, unknown>): DrugRow {
  return {
    id: String(r.id),
    genericName: String(r.generic_name ?? "").trim(),
    brandName: strOrNull(r.brand_name),
    composition: strOrNull(r.composition),
    strength: strOrNull(r.strength),
    form: strOrNull(r.form),
    scheduleClass: strOrNull(r.schedule_class),
    verified: r.verified === true,
    therapeuticClass: strOrNull(r.therapeutic_class),
    isNlem: r.is_nlem === true,
  };
}

export async function searchDrugMaster(clinicId: string, query: string, limit = 8): Promise<DrugRow[]> {
  const { data, error } = await callRpc("search_drug_master", { _doctor_id: clinicId, _query: query, _limit: limit });
  if (error) throw new Error(error.message);
  return rows(data).map(toDrug);
}

export async function getDrugMasterByIds(clinicId: string, ids: string[]): Promise<DrugRow[]> {
  if (ids.length === 0) return [];
  const { data, error } = await callRpc("get_drug_master_by_ids", { _doctor_id: clinicId, _ids: ids });
  if (error) throw new Error(error.message);
  return rows(data).map(toDrug);
}

export async function getPharmacyItemMaster(clinicId: string, itemIds: string[]): Promise<PharmacyItemMaster[]> {
  if (itemIds.length === 0) return [];
  const { data, error } = await callRpc("get_pharmacy_item_master", { _doctor_id: clinicId, _item_ids: itemIds });
  if (error) throw new Error(error.message);
  return rows(data).map((r) => ({
    itemId: String(r.item_id),
    masterDrugId: strOrNull(r.master_drug_id),
    genericName: strOrNull(r.generic_name),
  }));
}

/** One row per active catalog item linked to each drug (a drug stocked under two items gives two rows). */
export async function getStockForDrugs(clinicId: string, drugIds: string[]): Promise<DrugStockRow[]> {
  if (drugIds.length === 0) return [];
  const { data, error } = await callRpc("get_pharmacy_stock_for_drugs", { _doctor_id: clinicId, _drug_ids: drugIds });
  if (error) throw new Error(error.message);
  return rows(data).map((r) => ({
    drugId: String(r.drug_id),
    itemId: String(r.item_id),
    name: String(r.name ?? ""),
    sellableQty: typeof r.sellable_qty === "number" ? r.sellable_qty : Number(r.sellable_qty ?? 0) || 0,
  }));
}

const UNIT_BY_FORM: Record<string, MedicineUnit> = { tablet: "tablet", capsule: "capsule", syrup: "ml", drops: "drops" };

/** The line fields a master pick sets. Name is the brand when there is one, else the generic. */
export function drugToLinePatch(drug: Pick<DrugRow, "id" | "genericName" | "brandName" | "strength" | "form">): DrugPatch {
  const patch: DrugPatch = {
    drug_id: drug.id,
    generic: drug.genericName,
    name: drug.brandName?.trim() || drug.genericName,
    strength: drug.strength?.trim() ?? "",
  };
  const unit = UNIT_BY_FORM[(drug.form ?? "").trim().toLowerCase()];
  if (unit) patch.unit = unit;
  return patch;
}

export interface DrugSourceStatus {
  source: string;
  /** Release date (YYYY-MM-DD) of the newest release this source has loaded. */
  release: string;
  finished: boolean;
  inserted: number;
  updated: number;
  skipped: number;
  rejected: number;
  deactivated: number;
  /** Active rows of this source in the drug list; null when it could not be counted. */
  activeRows: number | null;
}

type UntypedFrom = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0) || 0);

/**
 * Read-only: the newest release per source (drug_master_releases) and its active rows. Imports run from the CLI tool
 * (tools/drug-import), never from the browser, so nothing here writes. Reads are limited by RLS to platform admins.
 */
export async function fetchDrugSourceStatus(): Promise<{ sources: DrugSourceStatus[] }> {
  const db = supabase as unknown as UntypedFrom;
  const { data, error } = await db
    .from("drug_master_releases")
    .select("source, release, finished_at, inserted, updated, skipped, rejected, deactivated")
    .order("release", { ascending: false });
  if (error) throw new Error(error.message);
  const latest = new Map<string, Record<string, unknown>>();
  for (const r of rows(data)) {
    const s = String(r.source ?? "");
    const seen = latest.get(s);
    if (s && (!seen || String(r.release ?? "") > String(seen.release ?? ""))) latest.set(s, r);
  }
  const names = [...latest.keys()].sort();
  const sources = await Promise.all(names.map(async (source): Promise<DrugSourceStatus> => {
    const r = latest.get(source)!;
    const { count, error: countError } = await db
      .from("drug_master")
      .select("id", { count: "exact", head: true })
      .eq("source", source)
      .eq("is_active", true);
    return {
      source,
      release: String(r.release ?? ""),
      finished: !!r.finished_at,
      inserted: num(r.inserted),
      updated: num(r.updated),
      skipped: num(r.skipped),
      rejected: num(r.rejected),
      deactivated: num(r.deactivated),
      activeRows: countError || typeof count !== "number" ? null : count,
    };
  }));
  return { sources };
}
