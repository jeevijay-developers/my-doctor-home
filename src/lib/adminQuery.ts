// A tiny read cache for admin screens: a module-level Map with a freshness window, in-flight
// de-duplication and prefix invalidation. It is deliberately NOT built on React Query's
// `useQueryClient`, which throws when no QueryClientProvider is mounted (unit tests render
// components on their own). Plain hooks + a module cache behave the same with or without a provider.
//
// Behaviour of `useAdminQuery(key, fetcher)`:
//  - fresh entry (younger than `staleMs`, default 30 s): returned at once, no request;
//  - older entry: shown at once, refreshed in the background (stale-while-revalidate);
//  - nothing cached: `loading` is true until the first answer;
//  - `invalidateAdminQuery(prefix)` drops every entry whose key starts with `prefix` and makes every
//    mounted hook on such a key refetch, keeping the old data on screen until the new answer lands.
// Entries older than 5 minutes are never served. A request that started before an invalidation is
// not stored (it may predate the change that caused the invalidation).
//
// Keys must include everything the fetcher depends on (patient id, clinic id, ...).
import { useCallback, useEffect, useRef, useState } from "react";

const HARD_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 200;

type Entry = { data: unknown; at: number };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Set<(prefix: string) => void>();
let generation = 0;

const peek = (key: string): Entry | undefined => {
  const e = cache.get(key);
  if (!e) return undefined;
  if (Date.now() - e.at > HARD_TTL_MS) { cache.delete(key); return undefined; }
  return e;
};

export function invalidateAdminQuery(prefix: string) {
  generation++;
  for (const k of Array.from(cache.keys())) if (k.startsWith(prefix)) cache.delete(k);
  for (const k of Array.from(inflight.keys())) if (k.startsWith(prefix)) inflight.delete(k);
  listeners.forEach((l) => l(prefix));
}

export function clearAdminQueryCache() {
  invalidateAdminQuery("");
}

/** Empties every module-level admin cache (this one and the review summary). Call on logout so the
 *  next person on the same browser never sees the previous clinic's cached rows. */
export function clearAdminCaches() {
  clearAdminQueryCache(); // the review summary is stored in this cache (key `reviews|...`)
}

function request<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const gen = generation;
  const p = fetcher().then((data) => {
    if (gen === generation) {
      cache.set(key, { data, at: Date.now() });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    }
    return data;
  }).finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

/** Non-hook read through the same cache (for loaders that are not hooks): fresh entry or one request. */
export function fetchAdminQuery<T>(key: string, fetcher: () => Promise<T>, staleMs = 30_000): Promise<T> {
  const hit = peek(key);
  if (hit && Date.now() - hit.at <= staleMs) return Promise.resolve(hit.data as T);
  return request(key, fetcher);
}

type State<T> = { key: string | null; data: T | undefined; error: unknown; loading: boolean };

export function useAdminQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options: { staleMs?: number } = {},
): { data: T | undefined; loading: boolean; error: unknown; refetch: () => Promise<void> } {
  const staleMs = options.staleMs ?? 30_000;
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const keyRef = useRef(key);
  keyRef.current = key;
  // Only the newest request of this hook may update the state.
  const seqRef = useRef(0);

  const [state, setState] = useState<State<T>>(() => {
    const hit = key ? peek(key) : undefined;
    return { key, data: hit?.data as T | undefined, error: null, loading: !!key && !hit };
  });

  const run = useCallback(async (k: string, showLoading: boolean) => {
    if (showLoading) setState((s) => (s.key === k ? { ...s, loading: true } : { key: k, data: undefined, error: null, loading: true }));
    const seq = ++seqRef.current;
    try {
      const data = await request(k, () => fetcherRef.current());
      if (keyRef.current !== k || seq !== seqRef.current) return;
      setState({ key: k, data, error: null, loading: false });
    } catch (error) {
      if (keyRef.current !== k || seq !== seqRef.current) return;
      console.error("Admin query failed:", k, error);
      setState((s) => ({ key: k, data: s.key === k ? s.data : undefined, error, loading: false }));
    }
  }, []);

  useEffect(() => {
    if (!key) { setState({ key: null, data: undefined, error: null, loading: false }); return; }
    const hit = peek(key);
    if (hit) {
      setState({ key, data: hit.data as T, error: null, loading: false });
      if (Date.now() - hit.at > staleMs) void run(key, false);
      return;
    }
    void run(key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!key) return;
    const onInvalidate = (prefix: string) => { if (key.startsWith(prefix)) void run(key, false); };
    listeners.add(onInvalidate);
    return () => { listeners.delete(onInvalidate); };
  }, [key, run]);

  const refetch = useCallback(async () => {
    if (keyRef.current) await run(keyRef.current, false);
  }, [run]);

  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    loading: !!key && (!current || state.loading),
    error: current ? state.error : null,
    refetch,
  };
}

// Keys of the patient medical-record tabs: `mr|<patient id>|<tab>[|...]`.
export const medicalRecordKey = (patientId: string, tab: string, ...rest: string[]) =>
  ["mr", patientId, tab, ...rest].join("|");
// Drops every cached tab of one patient (any change to the record can show on several tabs).
export const invalidatePatientRecord = (patientId: string) => invalidateAdminQuery(`mr|${patientId}|`);
