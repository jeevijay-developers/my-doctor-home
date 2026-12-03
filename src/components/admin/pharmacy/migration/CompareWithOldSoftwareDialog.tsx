import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FileUp, HelpCircle, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_COMPARE_BYTES, MAX_COMPARE_ROWS, parsePharmacyCsv, type ImportRow } from "@/lib/pharmacyCsv";
import { fetchCatalogSummary } from "@/lib/pharmacy/catalogList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { endMigrationMode, fetchAllBatches, fetchLicenceInfo } from "@/lib/pharmacy/migrationData";
import {
  DIFF_LABELS, diffStock, diffToCsv, evaluateReadiness, formatCount, type ReadinessInput, type StockDiff,
} from "@/lib/pharmacy/migrationTools";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the parallel run was ended, so the page can drop its banner. */
  onSwitchedOver: () => void;
};

type Comparison = { diff: StockDiff; fileName: string; at: Date; unreadable: number; rows: ImportRow[] };
type Extras = { gstMissing: number | null; licence: ReadinessInput["licence"] };

const MAX_ROWS_SHOWN = 200;

const readFile = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const CompareWithOldSoftwareDialog = ({ open, onOpenChange, onSwitchedOver }: Props) => {
  const [busy, setBusy] = useState<"reading" | "comparing" | "switching" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [extras, setExtras] = useState<Extras | null>(null);
  const [override, setOverride] = useState(false);
  const run = useRef(0);

  // The checklist reads the catalog and licence each time the dialog opens; the comparison itself is
  // kept while the page stays open so the user can close this window, fix things and come back.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setExtras(null);
    setOverride(false);
    Promise.all([
      fetchCatalogSummary().then((s) => s.gstMissing).catch(() => null),
      fetchLicenceInfo(),
    ]).then(([gstMissing, licence]) => { if (alive) setExtras({ gstMissing, licence }); });
    return () => { alive = false; };
  }, [open]);

  const compareRows = useCallback(async (rows: ImportRow[], fileName: string, unreadable: number) => {
    const id = ++run.current;
    setBusy("comparing");
    try {
      const snap = await fetchAllBatches();
      if (id !== run.current) return;
      if (snap.truncated) {
        setMessage("Your stock has more than 20,000 batches, which is more than this comparison can read. Compare a section at a time from Inventory instead.");
        return;
      }
      setComparison({ diff: diffStock(rows, snap.rows), fileName, at: new Date(), unreadable, rows });
    } catch {
      if (id === run.current) setMessage("Could not read your stock from Doctylia. Please try again.");
    } finally {
      if (id === run.current) setBusy(null);
    }
  }, []);

  const onFileChosen = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    if (file.size > MAX_COMPARE_BYTES) { setMessage("File is larger than 12 MB. Export fewer columns or one section at a time."); return; }
    setBusy("reading");
    let text: string;
    try { text = await readFile(file); } catch { setMessage("Could not read that file. Please choose a CSV file."); setBusy(null); return; }
    const parsed = parsePharmacyCsv(text, { maxRows: MAX_COMPARE_ROWS });
    if (parsed.fileError) { setMessage(parsed.fileError); setBusy(null); return; }
    if (parsed.rows.length === 0) { setMessage("No readable stock rows were found in that file."); setBusy(null); return; }
    await compareRows(parsed.rows, file.name, parsed.errors.length);
  };

  const readiness = evaluateReadiness({
    comparison: comparison
      ? { qtyDifferenceCount: comparison.diff.summary.qtyDifferenceCount, expiryMismatches: comparison.diff.summary.expiryMismatches, at: comparison.at }
      : null,
    gstMissing: extras?.gstMissing ?? null,
    licence: extras?.licence ?? null,
    today: istDateString(),
  });

  const switchOver = async () => {
    setBusy("switching");
    setMessage(null);
    try {
      await endMigrationMode();
      onSwitchedOver();
      onOpenChange(false);
    } catch {
      setMessage("Could not end the parallel run. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const s = comparison?.diff.summary;
  const shown = comparison?.diff.rows.slice(0, MAX_ROWS_SHOWN) ?? [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (busy !== "switching") onOpenChange(o); }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Compare with old software</DialogTitle>
          <DialogDescription>
            Export today's batch-wise closing stock from your old software as CSV and upload it here. We compare it with the stock in Doctylia right now: missing items, quantity differences and expiry differences.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="compare-file" className="flex items-center gap-1.5"><FileUp className="h-3.5 w-3.5" /> Closing stock CSV from your old software</Label>
          <Input
            id="compare-file"
            type="file"
            accept=".csv,text/csv"
            disabled={busy !== null}
            onChange={(e) => { void onFileChosen(e.target.files?.[0]); e.target.value = ""; }}
            className="h-10"
          />
          {busy === "reading" && <p className="text-sm text-muted-foreground" role="status">Reading file…</p>}
          {busy === "comparing" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Comparing with your stock…</p>
          )}
          {message && <p className="text-sm text-destructive" role="alert">{message}</p>}
        </div>

        {comparison && s && (
          <section className="space-y-3" aria-label="Comparison result">
            <p className="text-xs text-muted-foreground">
              {comparison.fileName} compared at {comparison.at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.
              Items are matched by name, strength and form{s.looseMatched > 0 ? `; ${s.looseMatched} matched by name and strength only` : ""}, batches by batch number.
            </p>
            {comparison.unreadable > 0 && (
              <p className="text-xs text-warning">{comparison.unreadable} {comparison.unreadable === 1 ? "row" : "rows"} in your file could not be read (for example no batch, expiry or MRP) and {comparison.unreadable === 1 ? "is" : "are"} not compared.</p>
            )}
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              {[
                ["Items missing in Doctylia", s.itemsMissing],
                ["Items only in Doctylia", s.itemsOnly],
                ["Batches with different quantity", s.batchQtyDiffs],
                ["Batches missing in Doctylia", s.batchesMissing],
                ["Batches only in Doctylia", s.batchesOnly],
                ["Expiry dates that differ", s.expiryMismatches],
              ].map(([label, n]) => (
                <div key={label as string} className="rounded-md border border-border p-2">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className={`text-lg font-semibold ${Number(n) === 0 ? "text-success" : "text-foreground"}`}>{formatCount(Number(n))}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Total quantity: old software {formatCount(s.oldTotalQty)}, Doctylia {formatCount(s.dbTotalQty)}. {formatCount(s.matchedBatches)} batches match exactly.
            </p>
            {comparison.diff.rows.length === 0 ? (
              <p className="text-sm text-success" role="status">No differences found. Your stock matches your old software.</p>
            ) : (
              <>
                <div className="max-h-72 overflow-auto rounded-md border border-border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted text-left">
                      <tr>
                        <th className="p-2">Difference</th><th className="p-2">Item</th><th className="p-2">Batch</th>
                        <th className="p-2 text-right">Old</th><th className="p-2 text-right">Doctylia</th><th className="p-2 text-right">Gap</th>
                        <th className="p-2">Expiry (old / Doctylia)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {shown.map((r, i) => (
                        <tr key={i}>
                          <td className="p-2">{DIFF_LABELS[r.kind]}</td>
                          <td className="p-2">{r.item}{r.strength ? ` ${r.strength}` : ""}</td>
                          <td className="p-2">{r.batch ?? ""}</td>
                          <td className="p-2 text-right">{r.oldQty === null ? "" : formatCount(r.oldQty)}</td>
                          <td className="p-2 text-right">{r.dbQty === null ? "" : formatCount(r.dbQty)}</td>
                          <td className="p-2 text-right">{r.diff === null ? "" : formatCount(r.diff)}</td>
                          <td className="p-2">{r.kind === "expiry" ? `${r.oldExpiry} / ${r.dbExpiry}` : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {comparison.diff.rows.length > MAX_ROWS_SHOWN && (
                  <p className="text-xs text-muted-foreground">Showing the first {MAX_ROWS_SHOWN} of {comparison.diff.rows.length}. Download the CSV for all of them.</p>
                )}
                <Button
                  type="button" variant="outline" size="sm"
                  onClick={() => downloadCsv("stock-comparison.csv", diffToCsv(comparison.diff.rows))}
                >
                  <Download className="mr-1.5 h-4 w-4" /> Download differences (CSV)
                </Button>
              </>
            )}
          </section>
        )}

        <section className="space-y-2 rounded-md border border-border p-3" aria-label="Ready to switch over">
          <h3 className="text-sm font-semibold text-foreground">Ready to switch over?</h3>
          {!extras ? (
            <p className="text-xs text-muted-foreground" role="status">Checking your catalog…</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {readiness.checks.map((c) => (
                <li key={c.id} className="flex items-start gap-2">
                  {c.status === "pass" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Done" />
                    : c.status === "fail" ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label="Not done" />
                    : <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Unknown" />}
                  <span><span className="font-medium">{c.label}.</span> <span className="text-muted-foreground">{c.detail}</span></span>
                </li>
              ))}
            </ul>
          )}
          {extras && !readiness.allPass && (
            <div className="flex items-start gap-2 pt-1">
              <Checkbox id="switch-override" checked={override} onCheckedChange={(v) => setOverride(v === true)} className="mt-0.5" />
              <Label htmlFor="switch-override" className="text-xs font-normal leading-snug">
                I have checked the items above myself and want to switch over anyway.
              </Label>
            </div>
          )}
          <div className="pt-1">
            <Button
              className="bg-royal hover:bg-royal/90"
              disabled={!extras || busy !== null || (!readiness.allPass && !override)}
              onClick={() => void switchOver()}
            >
              {busy === "switching" ? "Switching…" : "Confirm: stop running in parallel"}
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">This only removes the parallel-run banner. Your stock and sales are not changed.</p>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
};

export default CompareWithOldSoftwareDialog;
