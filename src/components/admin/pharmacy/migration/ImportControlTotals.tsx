import { useEffect, useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ImportRow } from "@/lib/pharmacyCsv";
import {
  compareFigures, computeControlTotals, formatCount, formatRupees, parseFigure,
  type OldFigureKey, type ValueBasis,
} from "@/lib/pharmacy/migrationTools";

const packSizeAssumedMessage = (n: number) =>
  `Pack size not in file: assumed 1 for ${n} ${n === 1 ? "item" : "items"}. Loose-tablet pricing uses pack size, check it on the Catalog page.`;

/** Prominent, non-blocking: shown in the preview and again in the result summary. */
export const PackSizeAssumedNotice = ({ count }: { count: number }) =>
  count > 0 ? (
    <div role="status" className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm font-medium text-foreground">
      {packSizeAssumedMessage(count)}
    </div>
  ) : null;

type Props = {
  rows: ImportRow[];
  /** Rows with problems: they are not in the totals, so the totals can fall short of the old software. */
  problemRows: number;
  /** Reports whether the Import button must stay disabled (a typed figure does not match, not yet acknowledged). */
  onBlockedChange: (blocked: boolean) => void;
};

const ImportControlTotals = ({ rows, problemRows, onBlockedChange }: Props) => {
  const totals = useMemo(() => computeControlTotals(rows), [rows]);
  const [typed, setTyped] = useState<Record<OldFigureKey, string>>({ items: "", qty: "", value: "" });
  const [basis, setBasis] = useState<ValueBasis>(totals.costAssumedRows === totals.stockRows ? "mrp" : "cost");
  const [ackFor, setAckFor] = useState<string | null>(null);

  const parsed = useMemo(() => {
    const out: Partial<Record<OldFigureKey, number | null>> = {};
    const bad: OldFigureKey[] = [];
    (Object.keys(typed) as OldFigureKey[]).forEach((k) => {
      const v = parseFigure(typed[k]);
      if (v !== null && Number.isNaN(v)) bad.push(k); else out[k] = v;
    });
    return { values: out, bad };
  }, [typed]);
  const checks = useMemo(() => compareFigures(totals, parsed.values, basis), [totals, parsed.values, basis]);
  const mismatches = checks.filter((c) => c.status === "mismatch");
  const signature = mismatches.map((m) => `${m.key}:${m.oldValue}`).join("|") + `|${basis}`;
  const acknowledged = mismatches.length === 0 || ackFor === signature;
  const blocked = mismatches.length > 0 && !acknowledged;

  useEffect(() => { onBlockedChange(blocked); }, [blocked, onBlockedChange]);
  // The dialog keeps the Import button disabled only while this panel is mounted.
  useEffect(() => () => onBlockedChange(false), [onBlockedChange]);

  const costNote =
    totals.stockRows === 0 ? null
    : totals.costAssumedRows === 0 ? null
    : totals.costAssumedRows === totals.stockRows
      ? "No cost price in this file: cost is assumed equal to MRP, so the value at cost equals the value at MRP."
      : `${totals.costAssumedRows} of ${totals.stockRows} stock rows have no cost price: their cost is assumed equal to MRP.`;

  const cell = "flex items-baseline justify-between gap-3 py-1";
  return (
    <section className="space-y-3 rounded-md border border-border p-3" aria-label="Control totals">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Control totals from your file</h3>
        <p className="text-xs text-muted-foreground">Check these against your old software before importing.</p>
      </div>
      <dl className="divide-y divide-border text-sm">
        <div className={cell}><dt>Item rows</dt><dd className="font-medium">{formatCount(totals.itemRows)}</dd></div>
        <div className={cell}><dt>Distinct items</dt><dd className="font-medium">{formatCount(totals.distinctItems)}</dd></div>
        <div className={cell}><dt>Batches with stock</dt><dd className="font-medium">{formatCount(totals.batches)}</dd></div>
        <div className={cell}><dt>Total quantity</dt><dd className="font-medium">{formatCount(totals.totalQty)}</dd></div>
        <div className={cell}><dt>Stock value at cost</dt><dd className="font-medium">{formatRupees(totals.valueCost)}</dd></div>
        <div className={cell}><dt>Stock value at MRP</dt><dd className="font-medium">{formatRupees(totals.valueMrp)}</dd></div>
      </dl>
      {costNote && <p className="text-xs text-warning">{costNote}</p>}
      {problemRows > 0 && (
        <p className="text-xs text-muted-foreground">
          {problemRows} {problemRows === 1 ? "row" : "rows"} with problems {problemRows === 1 ? "is" : "are"} not counted above, so these totals can be lower than your old software's.
        </p>
      )}
      {totals.repeatedRows > 0 && (
        <p className="text-xs text-warning">
          {totals.repeatedRows} {totals.repeatedRows === 1 ? "row repeats" : "rows repeat"} an item and batch that appears earlier in the file. Only the first is imported, so {formatCount(totals.repeatedQty)} units will not be imported.
        </p>
      )}

      <div className="space-y-2 border-t border-border pt-3">
        <h4 className="text-sm font-medium text-foreground">Totals from your old software (optional)</h4>
        <p className="text-xs text-muted-foreground">Type the figures your old software shows. Counts must match exactly; money may differ by up to ₹1 or 0.1%.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="old-items" className="text-xs">Total item count</Label>
            <Input id="old-items" inputMode="decimal" value={typed.items} onChange={(e) => setTyped((t) => ({ ...t, items: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="old-qty" className="text-xs">Total quantity</Label>
            <Input id="old-qty" inputMode="decimal" value={typed.qty} onChange={(e) => setTyped((t) => ({ ...t, qty: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="old-value" className="text-xs">Total stock value</Label>
            <Input id="old-value" inputMode="decimal" value={typed.value} onChange={(e) => setTyped((t) => ({ ...t, value: e.target.value }))} />
          </div>
        </div>
        <fieldset className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <legend className="sr-only">Stock value is at</legend>
          <span>That value is at</span>
          <label className="flex items-center gap-1"><input type="radio" name="value-basis" checked={basis === "cost"} onChange={() => setBasis("cost")} /> cost</label>
          <label className="flex items-center gap-1"><input type="radio" name="value-basis" checked={basis === "mrp"} onChange={() => setBasis("mrp")} /> MRP</label>
        </fieldset>
        {parsed.bad.length > 0 && <p className="text-xs text-destructive" role="alert">Enter numbers only (for example 1,25,000.50).</p>}
        {checks.length > 0 && (
          <ul className="space-y-1 text-sm" aria-label="Comparison with your old software">
            {checks.map((c) => (
              <li key={c.key} className={c.status === "match" ? "text-success" : "text-destructive"}>
                {c.status === "match"
                  ? `${c.label}: matches (${c.key === "value" ? formatRupees(c.fileValue) : formatCount(c.fileValue)})`
                  : `${c.label}: file has ${c.key === "value" ? formatRupees(c.fileValue) : formatCount(c.fileValue)}, old software has ${c.key === "value" ? formatRupees(c.oldValue) : formatCount(c.oldValue)} (difference ${c.key === "value" ? formatRupees(c.diff) : formatCount(c.diff)})`}
              </li>
            ))}
          </ul>
        )}
        {mismatches.length > 0 && (
          <div className="flex items-start gap-2 rounded-md bg-destructive/5 p-2">
            <Checkbox
              id="ack-mismatch"
              checked={acknowledged}
              onCheckedChange={(v) => setAckFor(v === true ? signature : null)}
              className="mt-0.5"
            />
            <Label htmlFor="ack-mismatch" className="text-xs font-normal leading-snug">
              I understand these figures do not match my old software and want to import anyway.
            </Label>
          </div>
        )}
      </div>
    </section>
  );
};

export default ImportControlTotals;
