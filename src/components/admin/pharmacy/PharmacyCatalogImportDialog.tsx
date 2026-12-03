import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, FileUp, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parsePharmacyCsv,
  pharmacyImportTemplate,
  type ImportRow,
  type RowError,
} from "@/lib/pharmacyCsv";
import { importPharmacyCatalog, type ImportOutcome, type SendImportFn } from "@/lib/pharmacyImport";
import { importErrorMessage } from "@/lib/pharmacyImportApi";
import { usePharmacyImportAccess } from "@/hooks/usePharmacyImportAccess";
import { snapshotBatchIds } from "@/lib/pharmacy/migrationData";
import ImportControlTotals, { PackSizeAssumedNotice } from "./migration/ImportControlTotals";
import ImportReconciliationCard from "./migration/ImportReconciliationCard";

export const MIGRATION_MODE_BANNER =
  "Running in parallel with your existing system — verify stock counts before switching over.";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
  /** Parallel-run flag, owned by the catalog page so its banner and this switch agree. */
  migrationMode: boolean;
  onMigrationModeChange: (on: boolean) => void;
};

type Preview = { fileName: string; rows: ImportRow[]; errors: RowError[]; packSizeAssumed: number };

const MAX_ERRORS_SHOWN = 50;
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : word.endsWith("ch") ? `${word}es` : `${word}s`}`;

const readFile = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const sendImport: SendImportFn = async (rows, fileName) => {
  const { data, error } = await supabase.rpc("import_pharmacy_catalog" as any, { _rows: rows, _file_name: fileName });
  return { data, error };
};

// The migration-mode flag is cosmetic (a banner only; no RPC reads it). If it is changed in
// another tab this switch can briefly show a stale value, which resolves on the next load. That
// is accepted on purpose: do not add synchronisation for it.
const PharmacyCatalogImportDialog = ({ open, onOpenChange, onImported, migrationMode, onMigrationModeChange }: Props) => {
  const [busy, setBusy] = useState<"reading" | "importing" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Extract<ImportOutcome, { ok: true }> | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  // Verified migration: the Import button waits for an acknowledgement when a typed old-software figure does not match.
  const [totalsBlocked, setTotalsBlocked] = useState(false);
  const [reconcile, setReconcile] = useState<{ rows: ImportRow[]; before: Set<string> | null } | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const { access, failed: accessFailed, refresh: refreshAccess } = usePharmacyImportAccess(open);
  const runId = useRef(0);
  // Set synchronously, so a second click before the next render cannot start a second import.
  const importing = useRef(false);

  const reset = () => {
    runId.current += 1;
    importing.current = false;
    setBusy(null); setMessage(null); setPreview(null); setResult(null); setModeError(null);
    setTotalsBlocked(false); setReconcile(null);
  };
  useEffect(() => { if (open) reset(); }, [open]);

  const handleOpenChange = (next: boolean) => {
    if (busy === "importing") return;
    onOpenChange(next);
  };

  const downloadTemplate = () => {
    const blob = new Blob([pharmacyImportTemplate()], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "pharmacy-catalog-import-template.csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const onFileChosen = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    if (file.size > MAX_IMPORT_BYTES) { setMessage("File is larger than 2 MB. Split it into smaller files."); return; }

    const id = ++runId.current;
    setBusy("reading");
    try {
      const text = await readFile(file);
      if (id !== runId.current) return;
      const parsed = parsePharmacyCsv(text);
      if (parsed.fileError) { setMessage(parsed.fileError); return; }
      setPreview({ fileName: file.name, rows: parsed.rows, errors: parsed.errors, packSizeAssumed: parsed.packSizeAssumedCount ?? 0 });
    } catch {
      if (id === runId.current) setMessage("Could not read that file. Please choose a CSV file.");
    } finally {
      if (id === runId.current) setBusy(null);
    }
  };

  const startImport = async () => {
    if (importing.current || !preview || preview.rows.length === 0) return;
    importing.current = true;
    const id = runId.current;
    setBusy("importing");
    setMessage(null);
    try {
      // Remember which batches exist now, so the reconciliation can count only what this import adds.
      const before = await snapshotBatchIds();
      const res = await importPharmacyCatalog(preview.rows, sendImport, preview.fileName);
      // The catalog and the day's allowance changed even if the dialog was closed meanwhile.
      if (res.ok) onImported();
      void refreshAccess();
      if (id !== runId.current) return;
      if (res.ok) { setReconcile({ rows: preview.rows, before }); setResult(res); }
      else setMessage((res as Extract<ImportOutcome, { ok: false }>).message); // no strictNullChecks, so `else` does not narrow
    } finally {
      if (id === runId.current) { importing.current = false; setBusy(null); }
    }
  };

  const toggleMigrationMode = async (on: boolean) => {
    if (modeBusy) return;
    setModeBusy(true);
    setModeError(null);
    try {
      const { error } = await supabase.rpc("set_pharmacy_migration_mode" as any, { _on: on });
      if (error) setModeError("Could not change this setting. Please try again.");
      else onMigrationModeChange(on);
    } catch {
      setModeError("Could not change this setting. Please try again.");
    } finally {
      setModeBusy(false);
    }
  };

  const locked = !!access && !access.eligible;
  const shownRejected = result?.rejected.slice(0, MAX_ERRORS_SHOWN) ?? [];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import drug catalog from CSV</DialogTitle>
          <DialogDescription>
            Bring your items and opening stock over from Marg, Busy, Tally or a spreadsheet. Export your batch-wise stock report to Excel, then choose File, then Save As, then CSV. Title lines above the column names and Total rows are ignored. For stock rows we need Batch, Expiry, MRP and Quantity columns; Form is read from the item name when there is no Form column.
          </DialogDescription>
        </DialogHeader>

        {!access && !accessFailed ? (
          <p className="py-6 text-center text-sm text-muted-foreground" role="status">Checking your plan…</p>
        ) : result ? (
          <div className="space-y-3 text-sm">
            <p className="font-medium text-foreground" role="status">Imported {plural(result.imported, "item")}</p>
            {preview && preview.packSizeAssumed > 0 && <PackSizeAssumedNotice count={result.imported} />}
            {result.duplicates > 0 && <p className="text-muted-foreground">{result.duplicates} skipped because they already exist</p>}
            {(preview?.errors.length ?? 0) > 0 && (
              <p className="text-muted-foreground">{plural(preview!.errors.length, "row")} with problems were not imported.</p>
            )}
            {(result.batchesPastExpiry ?? 0) > 0 && (
              <p className="text-warning">
                {plural(result.batchesPastExpiry!, "batch")} {result.batchesPastExpiry === 1 ? "was" : "were"} imported with an
                expiry date already in the past. {result.batchesPastExpiry === 1 ? "It" : "They"} won't appear as sellable stock,
                but {result.batchesPastExpiry === 1 ? "is" : "are"} kept for compliance records.
              </p>
            )}
            {(result.costPriceAssumed ?? 0) > 0 && (
              <p className="text-warning">
                {plural(result.costPriceAssumed!, "item")} used MRP as {result.costPriceAssumed === 1 ? "its" : "their"} cost
                price because no Cost Price was given.
              </p>
            )}
            {result.rejectedCount > 0 && (
              <div className="space-y-1">
                <p className="text-destructive">{plural(result.rejectedCount, "row")} could not be saved{shownRejected.length > 0 ? ":" : "."}</p>
                <ul className="text-xs text-muted-foreground list-disc pl-5">
                  {shownRejected.map((f) => <li key={f.line}>Line {f.line} · {f.name}: {f.message}</li>)}
                </ul>
                {shownRejected.length > 0 && result.rejectedCount > shownRejected.length && (
                  <p className="text-xs text-muted-foreground">Showing the first {shownRejected.length}.</p>
                )}
              </div>
            )}
            {reconcile && <ImportReconciliationCard rows={reconcile.rows} before={reconcile.before} serverRejected={result.rejectedCount} />}
            <DialogFooter>
              <Button className="bg-royal hover:bg-royal/90" onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : accessFailed ? (
          <div className="space-y-3 text-sm">
            <p className="text-destructive" role="alert">Could not check your import access. Please try again.</p>
            <Button variant="outline" onClick={() => void refreshAccess()}>Try again</Button>
          </div>
        ) : locked ? (
          <div className="space-y-3 text-sm">
            {access?.reason === "no_permission" ? (
              <p className="text-foreground">{importErrorMessage("NOT_ALLOWED")}</p>
            ) : (
              <>
                <p className="text-foreground">{importErrorMessage("NOT_ELIGIBLE")}</p>
                <Button asChild className="bg-royal hover:bg-royal/90">
                  <Link to="/admin/settings?tab=subscription">View plans</Link>
                </Button>
              </>
            )}
          </div>
        ) : busy === "importing" ? (
          <div className="py-6 text-center text-sm text-muted-foreground" role="status">
            <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
            Importing {plural(preview?.rows.length ?? 0, "item")}…
          </div>
        ) : preview ? (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground break-all">{preview.fileName}</p>
            <div className="space-y-1">
              <p className="font-medium text-success">{preview.rows.length} ready to import</p>
              <p className="text-muted-foreground">Items that already exist in your catalog are skipped when you import.</p>
              <p className={preview.errors.length > 0 ? "text-destructive" : "text-muted-foreground"}>{preview.errors.length} with problems (skipped)</p>
            </div>
            <PackSizeAssumedNotice count={preview.packSizeAssumed} />
            {preview.rows.length > 0 && <ImportControlTotals rows={preview.rows} problemRows={preview.errors.length} onBlockedChange={setTotalsBlocked} />}
            {message && <p className="text-sm text-destructive" role="alert">{message}</p>}
            {preview.errors.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-md border border-border divide-y divide-border">
                {preview.errors.slice(0, MAX_ERRORS_SHOWN).map((e) => (
                  <div key={e.line} className="p-2 space-y-0.5">
                    <div className="text-xs font-medium text-foreground">Line {e.line} · {e.name}</div>
                    <div className="text-[11px] text-destructive">{e.messages.join("; ")}</div>
                  </div>
                ))}
                {preview.errors.length > MAX_ERRORS_SHOWN && (
                  <div className="p-2 text-[11px] text-muted-foreground">…and {preview.errors.length - MAX_ERRORS_SHOWN} more.</div>
                )}
              </div>
            )}
            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" onClick={() => { reset(); }}>Choose another file</Button>
              <Button className="bg-royal hover:bg-royal/90" disabled={preview.rows.length === 0 || totalsBlocked} onClick={startImport}>
                Import {plural(preview.rows.length, "item")}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <ol className="space-y-3 text-sm text-foreground list-decimal pl-5 marker:font-semibold marker:text-royal" aria-label="How to import your catalog">
              <li>
                <span className="font-medium">Get the template.</span> Use the Download template button below, or export your item and stock list from your billing software as CSV.
              </li>
              <li>
                <span className="font-medium">Fill in the columns.</span>
                <ul className="mt-1 list-disc pl-5 space-y-0.5 text-muted-foreground">
                  <li>Required: Item Name. Pack Size is read when the file has it; without a Pack Size column every item gets 1 and you are warned.</li>
                  <li>Optional: Generic Name, Strength, Manufacturer, HSN Code, Schedule Class and Unit of Measure.</li>
                  <li>Opening stock, optional: Opening Stock Qty, with Batch Number, Expiry Date and MRP for any row that has stock. Cost Price defaults to MRP when left blank.</li>
                  <li>Dates are written DD/MM/YYYY, for example 15/03/2027. Month-only expiry such as 03/2027 means the last day of that month.</li>
                </ul>
              </li>
              <li>
                <span className="font-medium">Check the limits.</span>
                <ul className="mt-1 list-disc pl-5 space-y-0.5 text-muted-foreground">
                  <li>Up to {MAX_IMPORT_ROWS.toLocaleString("en-IN")} items and 2 MB per file.</li>
                  <li>Items that already exist (same name, strength, form and manufacturer) and rows with problems are skipped, never overwritten.</li>
                  <li>Each item takes one batch; an item repeated in the file is skipped after its first row.</li>
                </ul>
              </li>
              <li><span className="font-medium">Choose the file</span> below to preview it before anything is saved.</li>
            </ol>
            <div className="space-y-1.5">
              <Label htmlFor="pharmacy-import-file" className="flex items-center gap-1.5"><FileUp className="h-3.5 w-3.5" /> CSV file</Label>
              <Input
                id="pharmacy-import-file"
                type="file"
                accept=".csv,text/csv"
                disabled={busy === "reading"}
                onChange={(e) => { void onFileChosen(e.target.files?.[0]); e.target.value = ""; }}
                className="h-10"
              />
              {access?.max_per_day !== undefined && (
                <p className="text-xs text-muted-foreground">
                  Imports today: {Number(access.imports_today ?? 0)} of {Number(access.max_per_day)}.
                </p>
              )}
            </div>
            {busy === "reading" && <p className="text-sm text-muted-foreground" role="status">Reading file…</p>}
            {message && <p className="text-sm text-destructive" role="alert">{message}</p>}
            <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
              <Download className="h-4 w-4 mr-1.5" /> Download template
            </Button>
            <div className="rounded-md border border-border p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="pharmacy-migration-mode" className="text-sm">Running in parallel with my old system</Label>
                <Switch
                  id="pharmacy-migration-mode"
                  checked={migrationMode}
                  disabled={modeBusy}
                  onCheckedChange={(on) => void toggleMigrationMode(on)}
                />
              </div>
              <p className="text-xs text-muted-foreground">{MIGRATION_MODE_BANNER} Turn this off yourself once the numbers match.</p>
              {modeError && <p className="text-xs text-destructive" role="alert">{modeError}</p>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default PharmacyCatalogImportDialog;
