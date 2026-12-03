import { supabase } from "@/integrations/supabase/client";
import { normalizeScan, parseGs1, type Gs1Data } from "./barcode";

export interface BarcodeItem {
  item_id: string;
  name: string;
  strength: string | null;
  form: string;
  pack_size: number;
  is_active: boolean;
  sellable_qty: number;
  nearest_expiry: string | null;
  mrp: number | null;
}

export interface BarcodeLookupResult {
  item: BarcodeItem;
  /** GS1 data parsed from the scan (batch / expiry / qty), when the code was a GS1 string. */
  gs1: Gs1Data | null;
}

const CACHE_MAX = 200;
// Hits are cached for the session; stock figures move during a day, so a short TTL keeps the
// "out of stock" answer honest without hammering the database on repeat scans.
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; item: BarcodeItem }>();

export const clearBarcodeCache = () => cache.clear();

export class BarcodeLookupError extends Error {
  constructor(message = "Could not look up the barcode. Check your connection and try again.") {
    super(message);
    this.name = "BarcodeLookupError";
  }
}

/** Looks a scanned code up in the clinic's catalog. null = not in the catalog (never cached). */
export async function lookupItemByBarcode(doctorId: string, code: string): Promise<BarcodeLookupResult | null> {
  const clean = normalizeScan(code);
  if (!doctorId || !clean) return null;
  const gs1 = parseGs1(clean);
  const key = `${doctorId}|${gs1?.gtin ?? clean}`;

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { item: hit.item, gs1 };

  const { data, error } = await supabase.rpc("lookup_pharmacy_item_by_barcode", { _doctor_id: doctorId, _code: clean });
  if (error) throw new BarcodeLookupError();
  const row = (data as BarcodeItem[] | null)?.[0];
  if (!row) return null;

  const item: BarcodeItem = { ...row, sellable_qty: Number(row.sellable_qty), pack_size: Number(row.pack_size), mrp: row.mrp == null ? null : Number(row.mrp) };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), item });
  return { item, gs1 };
}
