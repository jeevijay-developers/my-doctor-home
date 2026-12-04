// A tiny ref-counted, keyed store: ONE fetch and ONE realtime subscription per key no matter
// how many components read it. The first subscriber opens it, the last one closes it (state is
// dropped then, so the next mount starts from `initial` and refetches). It has no provider, so
// a hook built on it also works outside the /admin tree (PlanEndedWall, checkout dialogs).
// Deliberately free of any supabase import: callers pass the fetch and realtime functions in.

export interface StoreHelpers<S> {
  get: () => S;
  /** Ignored when a newer load started or the entry was closed meanwhile. */
  set: (next: S) => void;
}

export interface KeyedStoreConfig<S> {
  initial: S;
  load: (key: string, h: StoreHelpers<S>) => Promise<void>;
  /** Opens realtime / DOM listeners; `refetch` re-runs load. Returns the cleanup. */
  open: (key: string, refetch: () => void) => () => void;
}

interface Entry<S> {
  state: S;
  listeners: Set<() => void>;
  seq: number;
  sig?: string;
  lastStart: number;
  close: () => void;
}

export function createKeyedStore<S>(cfg: KeyedStoreConfig<S>) {
  const entries = new Map<string, Entry<S>>();

  const run = (key: string, e: Entry<S>): Promise<void> => {
    const seq = ++e.seq;
    e.lastStart = Date.now();
    const current = () => entries.get(key) === e && e.seq === seq;
    return cfg
      .load(key, {
        get: () => e.state,
        set: (next) => {
          if (!current() || Object.is(next, e.state)) return;
          e.state = next;
          e.listeners.forEach((l) => l());
        },
      })
      .catch(() => {});
  };

  const refetch = (key: string, opts?: { coalesceMs?: number }): Promise<void> => {
    const e = entries.get(key);
    if (!e) return Promise.resolve();
    if (opts?.coalesceMs && Date.now() - e.lastStart < opts.coalesceMs) return Promise.resolve();
    return run(key, e);
  };

  const subscribe = (key: string, listener: () => void): (() => void) => {
    let e = entries.get(key);
    if (!e) {
      const created: Entry<S> = { state: cfg.initial, listeners: new Set(), seq: 0, lastStart: 0, close: () => {} };
      entries.set(key, created);
      e = created;
      try {
        created.close = cfg.open(key, () => void run(key, created));
      } catch {
        // Realtime unavailable: reads still work, they just do not live-update.
      }
      void run(key, created);
    }
    e.listeners.add(listener);
    const entry = e;
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size === 0 && entries.get(key) === entry) {
        entries.delete(key);
        try {
          entry.close();
        } catch {
          // Already torn down.
        }
      }
    };
  };

  /** Re-fetch once when `sig` changes (e.g. the plan fields on the profile), however many readers pass it. */
  const touch = (key: string, sig: string) => {
    const e = entries.get(key);
    if (!e) return;
    const changed = e.sig !== undefined && e.sig !== sig;
    e.sig = sig;
    if (changed) void run(key, e);
  };

  const get = (key: string): S => entries.get(key)?.state ?? cfg.initial;

  return { subscribe, get, refetch, touch };
}
