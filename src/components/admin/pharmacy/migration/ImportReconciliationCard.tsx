import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { ImportRow } from "@/lib/pharmacyCsv";
import { fetchAllBatches } from "@/lib/pharmacy/migrationData";
import { formatCount, formatRupees, reconcileImport, type Reconciliation } from "@/lib/pharmacy/migrationTools";

type Props = {
  /** The rows that were sent to the import (valid rows only). */
  rows: ImportRow[];
  /** Batch ids that existed before the import; null when they could not be listed. */
  before: ReadonlySet<string> | null;
  /** Rows the database refused during the import. */
  serverRejected?: number;
};

type State =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "done"; rec: Reconciliation };

const ImportReconciliationCard = ({ rows, before, serverRejected = 0 }: Props) => {
  const [state, setState] = useState<State>(before ? { kind: "loading" } : { kind: "unavailable" });

  useEffect(() => {
    if (!before) { setState({ kind: "unavailable" }); return; }
    let alive = true;
    setState({ kind: "loading" });
    fetchAllBatches()
      .then((snap) => {
        if (!alive) return;
        setState(snap.truncated ? { kind: "unavailable" } : { kind: "done", rec: reconcileImport(rows, snap.rows, before) });
      })
      .catch(() => { if (alive) setState({ kind: "unavailable" }); });
    return () => { alive = false; };
  }, [rows, before]);

  return (
    <section className="space-y-2 rounded-md border border-border p-3" aria-label="Reconciliation">
      <h3 className="text-sm font-semibold text-foreground">Reconciliation: file versus Doctylia</h3>
      {state.kind === "loading" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking what is now in your stock…
        </p>
      )}
      {state.kind === "unavailable" && (
        <p className="text-xs text-muted-foreground">
          Could not check the imported stock automatically. Open Inventory and compare its totals with your old software.
        </p>
      )}
      {state.kind === "done" && (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 font-normal">Figure</th>
                <th className="py-1 text-right font-normal">Your file</th>
                <th className="py-1 text-right font-normal">Now in Doctylia</th>
                <th className="py-1 text-right font-normal">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {state.rec.lines.map((l) => (
                <tr key={l.label}>
                  <td className="py-1">{l.label}</td>
                  <td className="py-1 text-right">{l.money ? formatRupees(l.file) : formatCount(l.file)}</td>
                  <td className="py-1 text-right">{l.money ? formatRupees(l.database) : formatCount(l.database)}</td>
                  <td className={`py-1 text-right font-medium ${l.match ? "text-success" : "text-destructive"}`}>{l.match ? "Matches" : "Differs"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {state.rec.allReconciled ? (
            <p className="text-sm text-success" role="status">Every imported batch is in your stock with the quantity from your file.</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground" role="status">
              {state.rec.skippedExistingBatches > 0 && (
                <li>
                  {state.rec.skippedExistingBatches} {state.rec.skippedExistingBatches === 1 ? "batch" : "batches"} ({formatCount(state.rec.skippedExistingQty)} units) belong to items that were already in your catalog, so they were skipped and not changed.
                </li>
              )}
              {state.rec.repeatedRows > 0 && (
                <li>
                  {state.rec.repeatedRows} {state.rec.repeatedRows === 1 ? "row repeats" : "rows repeat"} an item and batch earlier in the file; {formatCount(state.rec.repeatedQty)} units were not imported.
                </li>
              )}
              {serverRejected > 0 && (
                <li>{serverRejected} {serverRejected === 1 ? "row was" : "rows were"} refused by the database (listed above), so {serverRejected === 1 ? "its" : "their"} stock is not included.</li>
              )}
              {state.rec.quantityMismatches > 0 && (
                <li>{state.rec.quantityMismatches} imported {state.rec.quantityMismatches === 1 ? "batch holds" : "batches hold"} a different quantity than the file. Check Inventory.</li>
              )}
              {state.rec.skippedExistingBatches === 0 && state.rec.repeatedRows === 0 && state.rec.quantityMismatches === 0 && serverRejected === 0 && (
                <li>The figures differ for a reason not listed here. Open Inventory to check.</li>
              )}
            </ul>
          )}
          <p className="text-[11px] text-muted-foreground">Only batches created by this import are counted. Cost prices are written from your file (MRP where blank) and are not re-read here.</p>
        </>
      )}
    </section>
  );
};

export default ImportReconciliationCard;
