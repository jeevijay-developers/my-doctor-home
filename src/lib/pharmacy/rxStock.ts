// Screen-only stock hints for the prescribing form and the dispense dialog. Wrappers around the
// three read-only RPCs (search_pharmacy_for_prescribing, get_pharmacy_substitutes,
// get_pharmacy_stock_for_names). Nothing here is ever saved on a prescription or printed.
// The RPCs return EMPTY sets (never errors) for strangers, staff without access and clinics
// without the pharmacy feature, so empty results simply mean "show nothing".
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getStockForDrugs } from "@/lib/rx/drugMaster";

export const RX_STOCK_LOW_BELOW = 10;
export const RX_STOCK_MAX_NAMES = 50;
export const RX_STOCK_DEBOUNCE_MS = 400;
const CACHE_MAX = 200;
const CACHE_TTL_MS = 60_000;

export interface RxItem {
  itemId: string;
  name: string;
  strength: string | null;
  form: string | null;
  genericName: string | null;
  scheduleClass: string | null;
  sellableQty: number;
  nearestExpiry: string | null;
  expiring90Qty: number;
  mrp: number | null;
}

export type RxMatchKind = "exact" | "prefix" | "none" | "ambiguous";

export interface RxStockEntry {
  inputName: string;
  itemId: string | null;
  name: string | null;
  sellableQty: number | null;
  matchKind: RxMatchKind;
}

export type StockBand = "out" | "low" | "in";

export interface StockBandInfo {
  band: StockBand;
  label: string;
  /** True when some of the sellable stock expires within 90 days. */
  expiringSoon: boolean;
}

/** qty <= 0 out; qty < 10 low; otherwise in. Labels always carry text, never colour only. */
export function stockBand(qty: number, expiring90 = 0): StockBandInfo {
  const q = Number.isFinite(qty) ? qty : 0;
  const expiringSoon = expiring90 > 0;
  if (q <= 0) return { band: "out", label: "Out of stock", expiringSoon };
  if (q < RX_STOCK_LOW_BELOW) return { band: "low", label: `Low: ${q} left`, expiringSoon };
  return { band: "in", label: `In stock: ${q}`, expiringSoon };
}

type UntypedRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const callRpc: UntypedRpc = (fn, args) => (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function toItem(r: Record<string, unknown>): RxItem {
  return {
    itemId: String(r.item_id),
    name: String(r.name ?? ""),
    strength: strOrNull(r.strength),
    form: strOrNull(r.form),
    genericName: strOrNull(r.generic_name),
    scheduleClass: strOrNull(r.schedule_class),
    sellableQty: num(r.sellable_qty),
    nearestExpiry: strOrNull(r.nearest_expiry),
    expiring90Qty: num(r.expiring_90_qty),
    mrp: r.mrp === null || r.mrp === undefined ? null : num(r.mrp),
  };
}

const rows = (data: unknown): Record<string, unknown>[] => (Array.isArray(data) ? (data as Record<string, unknown>[]) : []);

/** Text a doctor's medicine-name field gets when an item is picked: name + strength (no repeat). */
export function medicineNameFor(item: Pick<RxItem, "name" | "strength">): string {
  const name = item.name.trim();
  const strength = item.strength?.trim();
  if (!strength || name.toLowerCase().includes(strength.toLowerCase())) return name;
  return `${name} ${strength}`;
}

export async function searchPharmacyForPrescribing(doctorId: string, query: string, limit = 8): Promise<RxItem[]> {
  const { data, error } = await callRpc("search_pharmacy_for_prescribing", { _doctor_id: doctorId, _query: query, _limit: limit });
  if (error) throw new Error(error.message);
  return rows(data).map(toItem);
}

export async function getPharmacySubstitutes(doctorId: string, itemId: string, limit = 5): Promise<RxItem[]> {
  const { data, error } = await callRpc("get_pharmacy_substitutes", { _doctor_id: doctorId, _item_id: itemId, _limit: limit });
  if (error) throw new Error(error.message);
  return rows(data).map(toItem);
}

/** Map key for a typed medicine name: trimmed and lower-cased. */
export const stockKey = (name: string): string => name.trim().toLowerCase();

// ---- LRU cache + request dedupe for get_pharmacy_stock_for_names ---------------------------

const cache = new Map<string, { at: number; entry: RxStockEntry }>();
const inflight = new Map<string, Promise<RxStockEntry>>();

export function clearRxStockCache(): void {
  cache.clear();
  inflight.clear();
}

const cacheKey = (doctorId: string, key: string) => `${doctorId}|${key}`;

function cacheGet(k: string): RxStockEntry | undefined {
  const hit = cache.get(k);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(k); return undefined; }
  cache.delete(k); // refresh recency
  cache.set(k, hit);
  return hit.entry;
}

function cacheSet(k: string, entry: RxStockEntry): void {
  cache.delete(k);
  cache.set(k, { at: Date.now(), entry });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

const NONE = (inputName: string): RxStockEntry => ({ inputName, itemId: null, name: null, sellableQty: null, matchKind: "none" });

/** Cached entries only (no network); used to paint instantly. */
export function peekRxStock(doctorId: string, names: string[]): Map<string, RxStockEntry> {
  const out = new Map<string, RxStockEntry>();
  for (const n of names) {
    const key = stockKey(n);
    const hit = key ? cacheGet(cacheKey(doctorId, key)) : undefined;
    if (hit) out.set(key, hit);
  }
  return out;
}

/**
 * Stock for typed medicine names in ONE RPC call (blank names ignored, at most 50 distinct).
 * Names already cached or in flight are not requested again. Result keyed by stockKey(name).
 */
export async function fetchRxStock(doctorId: string, names: string[]): Promise<Map<string, RxStockEntry>> {
  const keys = Array.from(new Set(names.map(stockKey).filter(Boolean))).slice(0, RX_STOCK_MAX_NAMES);
  const result = new Map<string, RxStockEntry>();
  const waiting: Promise<void>[] = [];
  const missing: string[] = [];

  for (const key of keys) {
    const ck = cacheKey(doctorId, key);
    const hit = cacheGet(ck);
    if (hit) { result.set(key, hit); continue; }
    const pending = inflight.get(ck);
    if (pending) { waiting.push(pending.then((e) => { result.set(key, e); })); continue; }
    missing.push(key);
  }

  if (missing.length > 0) {
    const call = callRpc("get_pharmacy_stock_for_names", { _doctor_id: doctorId, _names: missing })
      .then(({ data, error }) => {
        if (error) throw new Error(error.message);
        const byKey = new Map<string, RxStockEntry>();
        for (const r of rows(data)) {
          const kind = r.match_kind;
          const matchKind: RxMatchKind = kind === "exact" || kind === "prefix" || kind === "ambiguous" ? kind : "none";
          const inputName = String(r.input_name ?? "");
          byKey.set(stockKey(inputName), {
            inputName,
            itemId: matchKind === "exact" || matchKind === "prefix" ? strOrNull(r.item_id) : null,
            name: matchKind === "exact" || matchKind === "prefix" ? strOrNull(r.name) : null,
            sellableQty: matchKind === "exact" || matchKind === "prefix" ? num(r.sellable_qty) : null,
            matchKind,
          });
        }
        return byKey;
      });
    for (const key of missing) {
      const ck = cacheKey(doctorId, key);
      const p = call.then((byKey) => {
        const entry = byKey.get(key) ?? NONE(key);
        cacheSet(ck, entry);
        return entry;
      });
      p.then(() => inflight.delete(ck), () => inflight.delete(ck));
      inflight.set(ck, p);
      waiting.push(p.then((e) => { result.set(key, e); }));
    }
  }

  await Promise.all(waiting);
  return result;
}

// ---- stock by drug id (lines picked from the drug master) --------------------------------------

/** Map key for a drug id; cannot collide with stockKey() of a typed name. */
export const drugStockKey = (drugId: string): string => `\u0001${drugId}`;

/** Key to read a line's stock from useRxStock: by drug id while it is set, otherwise by text. */
export const rxLineStockKey = (name: string, drugId?: string): string => (drugId ? drugStockKey(drugId) : stockKey(name));

/**
 * Stock for drug ids in ONE RPC call, cached like the text lookups. A drug stocked under several
 * items is summed; itemId is the item with the most stock (for substitutes). A drug with no linked
 * item has matchKind "none", so no chip is shown. Result keyed by drugStockKey(id).
 */
export async function fetchRxStockByDrugs(doctorId: string, drugIds: string[]): Promise<Map<string, RxStockEntry>> {
  const ids = Array.from(new Set(drugIds.filter(Boolean))).slice(0, RX_STOCK_MAX_NAMES);
  const result = new Map<string, RxStockEntry>();
  const waiting: Promise<void>[] = [];
  const missing: string[] = [];

  for (const id of ids) {
    const key = drugStockKey(id);
    const ck = cacheKey(doctorId, key);
    const hit = cacheGet(ck);
    if (hit) { result.set(key, hit); continue; }
    const pending = inflight.get(ck);
    if (pending) { waiting.push(pending.then((e) => { result.set(key, e); })); continue; }
    missing.push(id);
  }

  if (missing.length > 0) {
    const call = getStockForDrugs(doctorId, missing).then((list) => {
      const byId = new Map<string, RxStockEntry>();
      for (const r of list) {
        const key = drugStockKey(r.drugId);
        const prev = byId.get(key);
        byId.set(key, {
          inputName: key,
          itemId: prev?.itemId ?? r.itemId, // rows arrive with the most stock first
          name: prev?.name ?? r.name,
          sellableQty: (prev?.sellableQty ?? 0) + r.sellableQty,
          matchKind: "exact",
        });
      }
      return byId;
    });
    for (const id of missing) {
      const key = drugStockKey(id);
      const ck = cacheKey(doctorId, key);
      const p = call.then((byId) => {
        const entry = byId.get(key) ?? NONE(key);
        cacheSet(ck, entry);
        return entry;
      });
      p.then(() => inflight.delete(ck), () => inflight.delete(ck));
      inflight.set(ck, p);
      waiting.push(p.then((e) => { result.set(key, e); }));
    }
  }

  await Promise.all(waiting);
  return result;
}

/**
 * Debounced (400 ms) stock lookup for the medicine names typed in a form. Does nothing (no
 * network, empty map) when `enabled` is false. Failures leave the previous hints untouched.
 */
export function useRxStock(doctorId: string | undefined, names: string[], enabled = true, drugIds: string[] = []): Map<string, RxStockEntry> {
  const keys = useMemo(
    () => Array.from(new Set(names.map(stockKey).filter(Boolean))).slice(0, RX_STOCK_MAX_NAMES),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [names.join("\u0000")],
  );
  // Lines that carry a drug id are looked up by id (pass their ids here and leave their names out of `names`).
  const idKeys = useMemo(
    () => Array.from(new Set(drugIds.filter(Boolean))).slice(0, RX_STOCK_MAX_NAMES),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drugIds.join("\u0000")],
  );
  const active = enabled && !!doctorId;
  const [fetched, setFetched] = useState<Map<string, RxStockEntry>>(new Map());
  const seq = useRef(0);

  useEffect(() => {
    if (!active || !doctorId || (keys.length === 0 && idKeys.length === 0)) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      const byText = keys.length > 0 ? fetchRxStock(doctorId, keys) : Promise.resolve(new Map<string, RxStockEntry>());
      const byId = idKeys.length > 0 ? fetchRxStockByDrugs(doctorId, idKeys) : Promise.resolve(new Map<string, RxStockEntry>());
      // Each source stands alone: one failing keeps the other's result and the earlier hints.
      Promise.allSettled([byText, byId]).then(([t, d]) => {
        if (mine !== seq.current) return;
        if (t.status === "rejected" && d.status === "rejected") return; // hints are optional: keep what we have
        setFetched((prev) => new Map([
          ...prev,
          ...(t.status === "fulfilled" ? t.value : []),
          ...(d.status === "fulfilled" ? d.value : []),
        ]));
      });
    }, RX_STOCK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [active, doctorId, keys, idKeys]);

  return useMemo(() => {
    const out = new Map<string, RxStockEntry>();
    if (!active) return out;
    for (const k of keys) {
      const e = fetched.get(k);
      if (e) out.set(k, e);
    }
    for (const id of idKeys) {
      const k = drugStockKey(id);
      const e = fetched.get(k);
      if (e) out.set(k, e);
    }
    return out;
  }, [active, keys, idKeys, fetched]);
}
