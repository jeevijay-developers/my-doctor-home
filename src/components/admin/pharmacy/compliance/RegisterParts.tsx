import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { complianceErrorMessage } from "@/lib/pharmacyCompliance";

export interface AppliedRange {
  from: string;
  to: string;
  /** Bumped by "Show registers"; 0 means nothing has been requested yet. */
  key: number;
}

/** Loads a register when a range has been applied. Stale answers are dropped. */
export function useRegisterData<T>(fetcher: () => Promise<T[]>, applied: AppliedRange, extra: unknown = null) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (applied.key === 0) return;
    let live = true;
    setLoading(true);
    setError(null);
    fetcher()
      .then((r) => live && setRows(r))
      .catch((e) => live && (setRows(null), setError(complianceErrorMessage(e))))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the applied range and `extra` are the real inputs
  }, [applied.key, applied.from, applied.to, extra]);
  return { rows, error, loading };
}

export function ExportCsvButton({ filename, build, disabled }: { filename: string; build: () => string; disabled?: boolean }) {
  return (
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => downloadCsv(filename, build())} className="print:hidden">
      Export CSV
    </Button>
  );
}

export function RegisterShell({ loading, error, notRequested, children }: { loading: boolean; error: string | null; notRequested: boolean; children: ReactNode }) {
  if (notRequested) return <p className="py-3 text-sm text-muted-foreground">Choose a date range and select Show registers.</p>;
  if (error) return <p role="alert" className="py-3 text-sm text-destructive">{error}</p>;
  if (loading) return <p className="py-3 text-sm text-muted-foreground">Loading...</p>;
  return <>{children}</>;
}

export const TABLE = "w-full text-sm";
export const TH = "py-2 pr-3 text-left font-medium align-bottom";
export const TD = "py-2 pr-3 align-top";
export const NOT_REC = <span className="italic text-muted-foreground">Not recorded</span>;
