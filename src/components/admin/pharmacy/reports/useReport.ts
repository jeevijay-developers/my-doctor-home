import { useEffect, useRef, useState } from "react";

/** Loads one report with a stale-response guard: `key` identifies the inputs, a newer request wins. */
export function useReport<T>(enabled: boolean, key: string, fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;

  useEffect(() => {
    if (!enabled) return;
    const id = ++latest.current;
    setLoading(true);
    fetchRef.current()
      .then((d) => { if (id === latest.current) { setData(d); setError(null); } })
      .catch((e: Error) => { if (id === latest.current) { setError(e.message); setData(null); } })
      .finally(() => { if (id === latest.current) setLoading(false); });
  }, [enabled, key, nonce]);

  return { data, loading, error, retry: () => setNonce((n) => n + 1) };
}
export type ReportState<T> = ReturnType<typeof useReport<T>>;
