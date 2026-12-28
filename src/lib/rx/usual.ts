// "Your usual dose" and "recent medicines" for the prescribing form (smart prescribing only).
// Wrappers around the read-only RPCs get_rx_medicine_stats and get_recent_medicines (migration
// 20261224161400_erx_usual.sql), a small cache, a debounced hook and the pure mapping from a usual
// dose to the form fields. Nothing here is saved by itself: a chip only fills the row, and the doctor
// still saves the prescription. The RPCs answer EMPTY for strangers and for clinics without erx.
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { parseMedicineExtras, type MedicineItem } from "@/lib/prescriptionMedicines";
import { doseKind, type DoseKind } from "@/lib/rx/medicineLine";
import { medicineKey } from "@/lib/pharmacy/rxDispense";
import type { MedicineFormItem } from "@/components/admin/prescriptions/rxShared";

export const USUAL_DEBOUNCE_MS = 400;
export const USUAL_MAX_KEYS = 50;
const CACHE_MAX = 200;
const CACHE_TTL_MS = 5 * 60_000;

/** The dose fields of a line that get_rx_medicine_stats reports as the usual dose. */
export type UsualDose = Pick<MedicineItem, "morning" | "afternoon" | "evening" | "durationDays" | "food"> &
  Partial<Pick<MedicineItem, "every_hours" | "dose_amount" | "unit" | "route" | "sos" | "max_per_day" | "stat">>;

export interface UsualEntry {
  key: string;
  uses: number;
  lastUsed: string | null;
  /** NULL when the doctor has no single usual dose (tapers, written instructions, no history). */
  usual: UsualDose | null;
}

export interface RecentMedicine {
  key: string;
  name: string;
  strength: string;
  drugId: string | null;
  uses: number;
  lastUsed: string | null;
}

/** Same key the database uses (name + strength, lower-cased, spaces collapsed). */
export const usualKey = (m: Pick<MedicineFormItem, "name" | "strength">): string => medicineKey(m);

// ---- reading what the database sends --------------------------------------------------------

const isBit = (v: unknown): v is 0 | 1 => v === 0 || v === 1;

/**
 * The usual dose from the RPC's json, or null when it is missing or unusable. Only valid values are kept;
 * a dose kind that cannot be read (for example every_hours out of range) gives null, never a plain schedule.
 */
export function parseUsual(raw: unknown): UsualDose | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const extras = parseMedicineExtras(r);
  if (r.every_hours !== undefined && r.every_hours !== null && extras.every_hours === undefined) return null;
  const days = r.durationDays;
  const durationDays = typeof days === "number" && Number.isInteger(days) && days > 0 && days <= 999 ? days : 0;
  const usual: UsualDose = {
    morning: isBit(r.morning) ? r.morning : 0,
    afternoon: isBit(r.afternoon) ? r.afternoon : 0,
    evening: isBit(r.evening) ? r.evening : 0,
    durationDays,
    food: r.food === "before" ? "before" : "after",
  };
  for (const k of ["every_hours", "dose_amount", "unit", "route", "sos", "max_per_day", "stat"] as const) {
    if (extras[k] !== undefined) (usual as Record<string, unknown>)[k] = extras[k];
  }
  // A dose with nothing to say (no times, no kind) is not a suggestion.
  const kind = doseKind(usual);
  if (kind === "schedule" && usual.morning + usual.afternoon + usual.evening === 0) return null;
  return usual;
}

// ---- label and form patch (pure) ------------------------------------------------------------

const daysWord = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

const KIND_TEXT: Record<DoseKind, (u: UsualDose) => string> = {
  schedule: (u) => `${u.morning}-${u.afternoon}-${u.evening}`,
  every_hours: (u) => (u.every_hours === 1 ? "every hour" : `every ${u.every_hours} hours`),
  sos: (u) => `SOS${u.max_per_day ? `, max ${u.max_per_day} a day` : ""}`,
  stat: () => "one time (stat)",
  taper: () => "",
};

/** "Usual: 1-0-1 x 5 days, after food". Every part comes from the dose itself. */
export function usualLabel(usual: UsualDose): string {
  const kind = doseKind(usual);
  const amount = usual.dose_amount ? `${usual.dose_amount}${usual.unit && usual.unit !== "other" ? ` ${usual.unit}` : ""}, ` : "";
  const days = kind !== "stat" && usual.durationDays > 0 ? ` x ${daysWord(usual.durationDays)}` : "";
  return `Usual: ${amount}${KIND_TEXT[kind](usual)}${days}, ${usual.food === "before" ? "before" : "after"} food`;
}

const text = (n: number | undefined): string => (n ? String(n) : "");

/**
 * The chip's text for what a tap will really fill: the full usual label when the whole dose goes in,
 * otherwise only the parts in `patch` (for example "Usual: 5 days" when the doctor already chose the times).
 */
export function usualPatchLabel(usual: UsualDose, patch: Partial<MedicineFormItem>, rowFood: "before" | "after" = "after"): string {
  const full = usualToPatch(usual);
  // After food is the form's default and is never "filled", so it does not count as left out.
  if (Object.keys(full).every((k) => k in patch || (k === "food" && usual.food === "after"))) {
    // The food part is only true when the row will really read that way once the patch is applied.
    const finalFood = "food" in patch ? usual.food : rowFood;
    const base = usualLabel(usual);
    const label = finalFood === usual.food ? base : base.replace(/, (before|after) food$/, "");
    return "route" in patch && usual.route ? `${label}, ${usual.route}` : label;
  }
  const kind = doseKind(usual);
  const parts: string[] = [];
  if ("dose_amount" in patch || "unit" in patch) {
    const unit = usual.unit && usual.unit !== "other" ? usual.unit : "";
    const amount = "dose_amount" in patch && usual.dose_amount ? String(usual.dose_amount) : "";
    parts.push([amount, unit].filter(Boolean).join(" "));
  }
  if (["morning", "afternoon", "evening", "every_hours", "sos", "stat"].some((k) => k in patch)) parts.push(KIND_TEXT[kind](usual));
  if ("durationDays" in patch) parts.push(daysWord(usual.durationDays));
  if ("food" in patch) parts.push(`${usual.food === "before" ? "before" : "after"} food`);
  if ("route" in patch && usual.route) parts.push(usual.route);
  return `Usual: ${parts.filter(Boolean).join(", ")}`;
}

/** Every form field the usual dose speaks for. Keys it does not use are absent (never "" or undefined). */
export function usualToPatch(usual: UsualDose): Partial<MedicineFormItem> {
  const patch: Partial<MedicineFormItem> = { food: usual.food };
  const kind = doseKind(usual);
  if (kind === "schedule") {
    patch.morning = usual.morning === 1;
    patch.afternoon = usual.afternoon === 1;
    patch.evening = usual.evening === 1;
  }
  if (usual.durationDays > 0 && kind !== "stat") patch.durationDays = String(usual.durationDays);
  if (kind === "every_hours") patch.every_hours = text(usual.every_hours);
  if (kind === "sos") {
    patch.sos = true;
    if (usual.max_per_day) patch.max_per_day = text(usual.max_per_day);
  }
  if (kind === "stat") patch.stat = true;
  if (usual.dose_amount) patch.dose_amount = text(usual.dose_amount);
  if (usual.unit) patch.unit = usual.unit;
  if (usual.route) patch.route = usual.route;
  return patch;
}

type Row = Pick<MedicineFormItem,
  "morning" | "afternoon" | "evening" | "durationDays" | "food" | "every_hours" | "dose_amount" | "unit" | "route" | "sos" | "max_per_day" | "stat" | "taper">;

/** The form fields the doctor can edit in a row (screen-only record of what was touched). */
export type TouchedField = "morning" | "afternoon" | "evening" | "every_hours" | "sos" | "max_per_day" | "stat" | "taper" |
  "durationDays" | "food" | "dose_amount" | "unit" | "route";
export const TOUCHABLE_FIELDS: readonly TouchedField[] = [
  "morning", "afternoon", "evening", "every_hours", "sos", "max_per_day", "stat", "taper", "durationDays", "food", "dose_amount", "unit", "route",
];

/**
 * The part of the usual dose that may still be applied to this row: only fields the doctor has not touched.
 * `touched` is the screen-only record of fields the doctor edited in this row (even when the value now looks
 * untouched, e.g. After Food chosen on purpose, or a time switched on and off again).
 * The times, every-N-hours, SOS, stat and taper settings are ONE choice, so they are applied together or not
 * at all. The dose amount and its unit are one choice too (an amount only means something with its unit).
 * After food is the form's default, so it only counts as free when it was never chosen. Empty object = nothing left to apply.
 */
export function untouchedPatch(row: Row, usual: UsualDose, touched: ReadonlySet<string> = new Set()): Partial<MedicineFormItem> {
  const full = usualToPatch(usual);
  const out: Partial<MedicineFormItem> = {};
  const kindKeys = ["morning", "afternoon", "evening", "every_hours", "sos", "max_per_day", "stat", "taper"] as const;
  const kindUntouched = !row.morning && !row.afternoon && !row.evening && !row.every_hours.trim() && !row.sos &&
    !row.max_per_day.trim() && !row.stat && row.taper.length === 0 && !kindKeys.some((k) => touched.has(k));
  const rowAmount = row.dose_amount.trim();
  const usualAmount = text(usual.dose_amount);
  const free: Record<string, boolean> = {
    // A one-time or tapering line has no duration of its own.
    durationDays: !row.durationDays.trim() && !touched.has("durationDays") && !row.stat && row.taper.length === 0,
    food: row.food === "after" && usual.food === "before" && !touched.has("food"),
    // An amount only with a unit it belongs to: blank unit or the usual unit.
    dose_amount: !rowAmount && !touched.has("dose_amount") && (!row.unit || row.unit === usual.unit),
    // A unit only when the amount is blank too, or already the usual amount.
    unit: !row.unit && !touched.has("unit") && (!rowAmount || rowAmount === usualAmount),
    route: !row.route && !touched.has("route"),
  };
  for (const [k, v] of Object.entries(full)) {
    const isKind = (kindKeys as readonly string[]).includes(k);
    if (isKind ? kindUntouched : free[k]) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

// ---- RPC wrappers + cache -------------------------------------------------------------------

type UntypedRpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const callRpc: UntypedRpc = (fn, args) => (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);
const rows = (d: unknown): Record<string, unknown>[] => (Array.isArray(d) ? (d as Record<string, unknown>[]) : []);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

const usualCache = new Map<string, { at: number; entry: UsualEntry }>();
const usualInflight = new Map<string, Promise<UsualEntry>>();
const recentCache = new Map<string, { at: number; list: RecentMedicine[] }>();

export function clearUsualCache(): void {
  usualCache.clear();
  usualInflight.clear();
  recentCache.clear();
}

// Every key carries who is asking (clinic + login): the answers come from SECURITY INVOKER functions, and a
// logout/login in the same tab does not reload the page, so the next login must never read this one's cache.
const ck = (scope: string, practitionerId: string | null, key: string) => JSON.stringify([scope, practitionerId ?? "", key]);

function cacheGet(k: string): UsualEntry | undefined {
  const hit = usualCache.get(k);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) { usualCache.delete(k); return undefined; }
  usualCache.delete(k);
  usualCache.set(k, hit);
  return hit.entry;
}

function cacheSet(k: string, entry: UsualEntry): void {
  usualCache.delete(k);
  usualCache.set(k, { at: Date.now(), entry });
  while (usualCache.size > CACHE_MAX) {
    const oldest = usualCache.keys().next().value;
    if (oldest === undefined) break;
    usualCache.delete(oldest);
  }
}

const NONE = (key: string): UsualEntry => ({ key, uses: 0, lastUsed: null, usual: null });

/** Cached entries only (no network), keyed by medicine key. */
export function peekUsual(scope: string, practitionerId: string | null, keys: string[]): Map<string, UsualEntry> {
  const out = new Map<string, UsualEntry>();
  for (const key of keys) {
    const hit = key ? cacheGet(ck(scope, practitionerId, key)) : undefined;
    if (hit) out.set(key, hit);
  }
  return out;
}

/**
 * The doctor's usual dose for medicine keys, in ONE call (blank keys ignored, at most 50). `practitionerId`
 * null means every doctor of the clinic. Keys already cached or in flight are not asked again; a medicine the
 * database did not report has no usual dose. Rejects when the call fails.
 */
export async function fetchUsualDoses(practitionerId: string | null, keys: string[], scope: string): Promise<Map<string, UsualEntry>> {
  const wanted = Array.from(new Set(keys.map((k) => k.trim()).filter(Boolean))).slice(0, USUAL_MAX_KEYS);
  const result = new Map<string, UsualEntry>();
  const waiting: Promise<void>[] = [];
  const missing: string[] = [];
  for (const key of wanted) {
    const hit = cacheGet(ck(scope, practitionerId, key));
    if (hit) { result.set(key, hit); continue; }
    const pending = usualInflight.get(ck(scope, practitionerId, key));
    if (pending) { waiting.push(pending.then((e) => { result.set(key, e); })); continue; }
    missing.push(key);
  }
  if (missing.length > 0) {
    // Optional arguments are sent as explicit null: PostgREST matches functions by argument names.
    const call = Promise.resolve(callRpc("get_rx_medicine_stats", { _practitioner_id: practitionerId ?? null, _keys: missing }))
      .then(({ data, error }) => {
        if (error) throw new Error(error.message);
        const byKey = new Map<string, UsualEntry>();
        for (const r of rows(data)) {
          const key = String(r.med_key ?? "");
          byKey.set(key, { key, uses: Number(r.uses) || 0, lastUsed: strOrNull(r.last_used), usual: parseUsual(r.usual) });
        }
        return byKey;
      });
    for (const key of missing) {
      const k = ck(scope, practitionerId, key);
      const p = call.then((byKey) => {
        const entry = byKey.get(key) ?? NONE(key);
        cacheSet(k, entry);
        return entry;
      });
      p.then(() => usualInflight.delete(k), () => usualInflight.delete(k));
      usualInflight.set(k, p);
      waiting.push(p.then((e) => { result.set(key, e); }));
    }
  }
  await Promise.all(waiting);
  return result;
}

/** The most used medicines of the doctor (a use in the last 30 days counts double). Rejects when the call fails. */
export async function fetchRecentMedicines(practitionerId: string | null, scope: string, limit = 12): Promise<RecentMedicine[]> {
  const k = JSON.stringify([scope, practitionerId ?? "", limit]);
  const hit = recentCache.get(k);
  if (hit && Date.now() - hit.at <= CACHE_TTL_MS) return hit.list;
  const { data, error } = await callRpc("get_recent_medicines", { _practitioner_id: practitionerId ?? null, _limit: limit });
  if (error) throw new Error(error.message);
  const list: RecentMedicine[] = [];
  for (const r of rows(data)) {
    const name = String(r.name ?? "").trim();
    if (!name) continue;
    const strength = String(r.strength ?? "").trim();
    list.push({
      key: String(r.med_key ?? usualKey({ name, strength })), name, strength,
      drugId: strOrNull(r.drug_id), uses: Number(r.uses) || 0, lastUsed: strOrNull(r.last_used),
    });
  }
  recentCache.set(k, { at: Date.now(), list });
  return list;
}

// ---- hooks ----------------------------------------------------------------------------------

/**
 * The usual dose for ONE medicine key, looked up 400 ms after the key stops changing. Nothing is requested
 * (and undefined comes back) while `enabled` is false or the key is blank. A failed call shows nothing.
 */
export function useUsualDose(practitionerId: string | null, medKey: string, enabled: boolean, scope: string): UsualEntry | undefined {
  const key = medKey.trim();
  const active = enabled && !!key;
  const [fetched, setFetched] = useState<{ id: string; entry: UsualEntry } | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!active) return;
    const id = ck(scope, practitionerId, key);
    if (cacheGet(id)) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      fetchUsualDoses(practitionerId, [key], scope).then((m) => {
        const entry = m.get(key);
        if (mine === seq.current && entry) setFetched({ id, entry });
      }, () => { /* hints are optional */ });
    }, USUAL_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [active, practitionerId, key, scope]);

  return useMemo(() => {
    if (!active) return undefined;
    const id = ck(scope, practitionerId, key);
    return cacheGet(id) ?? (fetched?.id === id ? fetched.entry : undefined);
  }, [active, practitionerId, key, fetched, scope]);
}

/** The recent medicines, loaded once while `enabled` is true. Empty on failure. */
export function useRecentMedicines(practitionerId: string | null, enabled: boolean, scope: string): RecentMedicine[] {
  const [state, setState] = useState<{ id: string; list: RecentMedicine[] } | null>(null);
  const id = JSON.stringify([scope, practitionerId ?? ""]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetchRecentMedicines(practitionerId, scope).then(
      (list) => {
        if (!live) return;
        setState({ id, list });
        // Warm the usual doses so that adding a recent medicine can bring its dose at once.
        if (list.length > 0) fetchUsualDoses(practitionerId, list.map((m) => m.key), scope).catch(() => {});
      },
      () => {},
    );
    return () => { live = false; };
  }, [enabled, practitionerId, scope, id]);
  return enabled && state?.id === id ? state.list : [];
}
