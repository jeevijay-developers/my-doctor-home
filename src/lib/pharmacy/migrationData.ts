// Data layer for the migration tools: reads Doctylia's live batches (paged, because PostgREST caps
// one response at 1000 rows), the licence details and the switch-over RPC. No new database objects:
// everything goes through pharmacy_batches_v (migration 20261203190000), pharmacy_settings and the
// existing set_pharmacy_migration_mode.
import { supabase } from "@/integrations/supabase/client";
import type { DbBatch } from "@/lib/pharmacy/migrationTools";

export const BATCH_PAGE = 1000;
export const BATCH_FETCH_CAP = 20000;

export interface BatchSnapshot {
  rows: DbBatch[];
  /** True when the clinic holds more stock batches than the cap: nothing built on it is reliable. */
  truncated: boolean;
}

const COLUMNS = "id,item_name,strength,form,batch_number,expiry_date,mrp,stock_qty";

/**
 * Every batch that holds stock, paged 1000 at a time up to 20,000. The clinic is decided by RLS
 * (the owner, or staff with pharmacy.view); `doctorId` only narrows it further when known.
 */
export async function fetchAllBatches(doctorId?: string | null): Promise<BatchSnapshot> {
  const rows: DbBatch[] = [];
  for (let from = 0; from < BATCH_FETCH_CAP; from += BATCH_PAGE) {
    let q = supabase.from("pharmacy_batches_v").select(COLUMNS).gt("stock_qty", 0);
    if (doctorId) q = q.eq("doctor_id", doctorId);
    // A stable order is required: paging an unordered result can repeat or skip rows.
    const { data, error } = await q.order("id", { ascending: true }).range(from, from + BATCH_PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as DbBatch[];
    rows.push(...page);
    if (page.length < BATCH_PAGE) return { rows, truncated: false };
  }
  // The cap was filled exactly: check whether anything is left.
  let more = supabase.from("pharmacy_batches_v").select("id").gt("stock_qty", 0);
  if (doctorId) more = more.eq("doctor_id", doctorId);
  const { data, error } = await more.order("id", { ascending: true }).range(BATCH_FETCH_CAP, BATCH_FETCH_CAP);
  if (error) throw new Error(error.message);
  return { rows, truncated: (data ?? []).length > 0 };
}

/** Ids of the batches that exist right now, or null when they cannot be listed completely. */
export async function snapshotBatchIds(doctorId?: string | null): Promise<Set<string> | null> {
  try {
    const snap = await fetchAllBatches(doctorId);
    return snap.truncated ? null : new Set(snap.rows.map((r) => r.id));
  } catch {
    return null;
  }
}

export interface LicenceInfo { required: boolean; number: string | null; expiry: string | null }

type SettingsRead = {
  from: (t: string) => { select: (c: string) => { maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }> } };
};

/** Licence number and expiry; a doctor dispensary does not need one. null when unreadable. */
export async function fetchLicenceInfo(): Promise<LicenceInfo | null> {
  try {
    const { data, error } = await (supabase as unknown as SettingsRead)
      .from("pharmacy_settings")
      .select("dispensing_mode,pharmacy_license_number,pharmacy_license_expiry")
      .maybeSingle();
    if (error) return null;
    // No settings row yet: the database default is a doctor dispensary.
    const mode = (data?.dispensing_mode as string | undefined) ?? "doctor_dispensary";
    const number = ((data?.pharmacy_license_number as string | null | undefined) ?? "").trim();
    return {
      required: mode === "licensed_pharmacy",
      number: number === "" ? null : number,
      expiry: (data?.pharmacy_license_expiry as string | null | undefined) ?? null,
    };
  } catch {
    return null;
  }
}

type UntypedRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

/** Ends the parallel run (the existing set_pharmacy_migration_mode path). Throws on failure. */
export async function endMigrationMode(): Promise<void> {
  const rpc = (supabase as unknown as { rpc: UntypedRpc }).rpc.bind(supabase);
  const { error } = await rpc("set_pharmacy_migration_mode", { _on: false });
  if (error) throw new Error(error.message);
}
