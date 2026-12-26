// Suggestions for the typed diagnosis (smart prescribing only): the doctor's own usual medicines and
// saved sets for it. Wrappers around the read-only RPCs get_rx_suggestions and get_rx_set_suggestions
// (migration 20261224201000_erx_suggestions.sql), a small cache and a debounced hook. Nothing here adds
// anything to a prescription: the chips only offer, the doctor accepts.
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const SUGGESTION_MIN_CHARS = 3;
export const SUGGESTION_DEBOUNCE_MS = 500;
export const SUGGESTION_LIMIT = 8;
const CACHE_MAX = 100;
const CACHE_TTL_MS = 5 * 60_000;

export interface MedicineSuggestion {
  /** The database's medicine key (name + strength, lower-cased): what accept/reject events are logged under. */
  key: string;
  name: string;
  strength: string;
  drugId: string | null;
  uses: number;
}

export interface SetSuggestion {
  setId: string;
  name: string;
  matchedTag: string;
  useCount: number;
}

type UntypedRpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const callRpc: UntypedRpc = (fn, args) => (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);
const rows = (d: unknown): Record<string, unknown>[] => (Array.isArray(d) ? (d as Record<string, unknown>[]) : []);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What is sent to the database: trimmed, spaces collapsed. Under the minimum length nothing is asked. */
export const cleanDiagnosis = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const diagnosisBigEnough = (raw: string): boolean => cleanDiagnosis(raw).length >= SUGGESTION_MIN_CHARS;

type Cached<T> = { at: number; value: T };
const medCache = new Map<string, Cached<MedicineSuggestion[]>>();
const setCache = new Map<string, Cached<SetSuggestion[]>>();

export function clearSuggestionCache(): void {
  medCache.clear();
  setCache.clear();
}

// Every key carries who is asking (clinic + login) so a logout/login in the same tab never reads another's answer.
const ck = (scope: string, practitionerId: string | null, diagnosis: string) =>
  JSON.stringify([scope, practitionerId ?? "", cleanDiagnosis(diagnosis).toLowerCase()]);

function remember<T>(cache: Map<string, Cached<T>>, k: string, value: T): void {
  cache.delete(k);
  cache.set(k, { at: Date.now(), value });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function recall<T>(cache: Map<string, Cached<T>>, k: string): T | undefined {
  const hit = cache.get(k);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(k); return undefined; }
  return hit.value;
}

/** Medicines the doctor prescribed for a similar diagnosis, best first. Rejects when the call fails. */
export async function fetchSuggestions(practitionerId: string | null, diagnosis: string, scope = ""): Promise<MedicineSuggestion[]> {
  if (!diagnosisBigEnough(diagnosis)) return [];
  const k = ck(scope, practitionerId, diagnosis);
  const hit = recall(medCache, k);
  if (hit) return hit;
  // Optional arguments are sent as explicit null: PostgREST matches functions by argument names.
  const { data, error } = await callRpc("get_rx_suggestions", {
    _practitioner_id: practitionerId ?? null, _diagnosis: cleanDiagnosis(diagnosis), _limit: SUGGESTION_LIMIT,
  });
  if (error) throw new Error(error.message);
  const list: MedicineSuggestion[] = [];
  for (const r of rows(data)) {
    const name = String(r.name ?? "").trim();
    if (!name) continue;
    const strength = String(r.strength ?? "").trim();
    list.push({
      key: String(r.med_key ?? `${name} ${strength}`.trim().toLowerCase()),
      name, strength,
      drugId: typeof r.drug_id === "string" && UUID.test(r.drug_id) ? r.drug_id : null,
      uses: Number(r.uses) || 0,
    });
  }
  remember(medCache, k, list);
  return list;
}

/** The doctor's saved sets tagged with a similar diagnosis, closest first. Rejects when the call fails. */
export async function fetchSetSuggestions(practitionerId: string | null, diagnosis: string, scope = ""): Promise<SetSuggestion[]> {
  if (!diagnosisBigEnough(diagnosis)) return [];
  const k = ck(scope, practitionerId, diagnosis);
  const hit = recall(setCache, k);
  if (hit) return hit;
  const { data, error } = await callRpc("get_rx_set_suggestions", {
    _practitioner_id: practitionerId ?? null, _diagnosis: cleanDiagnosis(diagnosis),
  });
  if (error) throw new Error(error.message);
  const list: SetSuggestion[] = [];
  for (const r of rows(data)) {
    if (typeof r.set_id !== "string" || !String(r.name ?? "").trim()) continue;
    list.push({ setId: r.set_id, name: String(r.name), matchedTag: String(r.matched_tag ?? ""), useCount: Number(r.use_count) || 0 });
  }
  remember(setCache, k, list);
  return list;
}

const NONE = { medicines: [] as MedicineSuggestion[], sets: [] as SetSuggestion[] };

/**
 * Suggestions for the diagnosis, asked 500 ms after typing stops and only from 3 characters on.
 * Nothing is requested (and empty lists come back) while `enabled` is false. A failed call shows nothing.
 */
export function useDiagnosisSuggestions(
  practitionerId: string | null, diagnosis: string, enabled: boolean, scope: string,
): { medicines: MedicineSuggestion[]; sets: SetSuggestion[] } {
  const clean = cleanDiagnosis(diagnosis);
  const active = enabled && diagnosisBigEnough(clean);
  const id = ck(scope, practitionerId, clean);
  const [state, setState] = useState<{ id: string; medicines: MedicineSuggestion[]; sets: SetSuggestion[] } | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!active) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      Promise.all([
        fetchSuggestions(practitionerId, clean, scope).catch(() => [] as MedicineSuggestion[]),
        fetchSetSuggestions(practitionerId, clean, scope).catch(() => [] as SetSuggestion[]),
      ]).then(([medicines, sets]) => {
        if (mine === seq.current) setState({ id, medicines, sets });
      });
    }, SUGGESTION_DEBOUNCE_MS);
    return () => { clearTimeout(timer); seq.current++; };
  }, [active, practitionerId, clean, scope, id]);

  return useMemo(() => (active && state?.id === id ? state : NONE), [active, state, id]);
}
