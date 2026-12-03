import { useEffect, useRef, useState } from "react";

/**
 * Server-paged list with a stale-response guard. `key` identifies the filter set: changing it goes
 * back to page 0 without a second fetch; `refreshKey` forces a reload (after a write).
 */
export function usePagedList<T>(
  enabled: boolean,
  key: string,
  refreshKey: number,
  fetchPage: (page: number) => Promise<{ rows: T[]; total: number }>,
) {
  const [pageState, setPageState] = useState({ key, page: 0 });
  const page = pageState.key === key ? pageState.page : 0;
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  useEffect(() => {
    if (!enabled) return;
    const id = ++latest.current;
    setLoading(true);
    fetchRef.current(page)
      .then((r) => {
        if (id !== latest.current) return;
        setRows(r.rows);
        setTotal(r.total);
        setError(null);
      })
      .catch((e: Error) => {
        if (id === latest.current) setError(e.message);
      })
      .finally(() => {
        if (id === latest.current) setLoading(false);
      });
  }, [enabled, key, page, refreshKey, nonce]);

  return {
    rows, total, page, loading, error,
    setPage: (p: number) => setPageState({ key, page: p }),
    retry: () => setNonce((n) => n + 1),
  };
}
