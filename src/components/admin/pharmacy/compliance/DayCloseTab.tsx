import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  closeNdpsDay,
  complianceErrorMessage,
  dayCloseToCsv,
  dmy,
  groupDayClose,
  istToday,
  type DayCloseRow,
} from "@/lib/pharmacyCompliance";
import { ExportCsvButton, TD, TH } from "./RegisterParts";

interface Props {
  doctorId: string;
  rows: DayCloseRow[] | null;
  from: string;
  to: string;
  /** pharmacy.manage: view-only staff see the status but no Close button. */
  canClose: boolean;
  onClosed: () => void;
  error?: string | null;
}

const STATUS_TEXT = { open: "Open", closed: "Closed", closed_late_entries: "Closed, later entries" } as const;

export default function DayCloseTab({ doctorId, rows, from, to, canClose, onClosed, error }: Props) {
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const today = istToday();
  const groups = groupDayClose(rows ?? []);

  const close = async () => {
    if (!target) return;
    setBusy(true);
    setDialogError(null);
    try {
      const n = await closeNdpsDay(doctorId, target);
      setNotice(`Closed ${dmy(target)}: ${n} narcotic item${n === 1 ? "" : "s"}.`);
      setTarget(null);
      onClosed();
    } catch (e) {
      setDialogError(complianceErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Closing a day locks that day's narcotic opening and closing stock in the record. Open days before today need closing.
        </p>
        <ExportCsvButton filename={`ndps-day-close-${from}-to-${to}.csv`} build={() => dayCloseToCsv(rows ?? [])} disabled={!rows?.length} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-success">{notice}</p>}
      {rows === null && !error ? (
        <p className="text-sm text-muted-foreground">Choose a date range and select Show registers.</p>
      ) : groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">No narcotic movements in this range.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className={TH}>Date</th><th className={TH}>Medicines</th><th className={TH}>Status</th><th className={`${TH} print:hidden`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const overdue = g.status === "open" && g.date < today;
                return (
                  <tr key={g.date} className={`border-b ${overdue ? "bg-warning/10" : ""}`}>
                    <td className={TD}>{dmy(g.date)}{g.date === today && <span className="ml-1 text-xs text-muted-foreground">(today)</span>}</td>
                    <td className={TD}>
                      <ul>
                        {g.items.map((i) => (
                          <li key={i.item_id}>
                            {i.item_name}: {i.movement_count} movement{i.movement_count === 1 ? "" : "s"}, {i.opening_stock} to {i.closing_stock}
                            {i.late_entry_count > 0 && <span className="text-warning"> ({i.late_entry_count} after close)</span>}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className={TD}>
                      <Badge variant="outline" className={overdue ? "border-warning text-warning" : g.status === "open" ? "" : "border-transparent bg-success/15 text-success"}>
                        {overdue ? "Open, overdue" : STATUS_TEXT[g.status]}
                      </Badge>
                    </td>
                    <td className={`${TD} print:hidden`}>
                      {canClose && g.status === "open" && (
                        <Button type="button" size="sm" variant="outline" onClick={() => { setDialogError(null); setTarget(g.date); }}>
                          Close this day
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={target !== null} onOpenChange={(o) => !o && !busy && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{target ? `Close ${dmy(target)}?` : "Close day"}</DialogTitle>
            <DialogDescription>
              This records the opening and closing stock of every narcotic medicine that moved on this day. It cannot be
              undone. Entries made for this day afterwards are still saved, but will be flagged as made after closing.
            </DialogDescription>
          </DialogHeader>
          {dialogError && <p role="alert" className="text-sm text-destructive">{dialogError}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setTarget(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={close}>{busy ? "Closing..." : "Close day"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
