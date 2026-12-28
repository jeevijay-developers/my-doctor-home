import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Copy, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useErxAccess } from "@/hooks/useErxAccess";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { describeLine, diffMedicines, fetchPreviousPrescriptions, isSameDiff, type PreviousRx } from "@/lib/rx/previous";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { drName, toMedicineItems, type MedicineFormItem } from "../rxShared";

type Props = {
  patientId: string;
  /** The selected doctor in a multi-doctor clinic: their prescriptions are listed first. */
  practitionerId: string | null;
  /** The slip as typed so far (to ask before replacing it, and to show what changed after repeating). */
  medicines: MedicineFormItem[];
  /** Multi-doctor clinics: the prescribing doctor's name, shown on each row (the list is not purely by date). */
  doctorName?: (practitionerId: string | null) => string | undefined;
  onCopyLine: (line: MedicineItem) => void;
  onRepeat: (rx: PreviousRx) => void;
  /** False when the chosen template has no medicines section: nothing could be copied onto the slip. */
  canCopy?: boolean;
  className?: string;
  /** Start expanded (the page keeps the list open in its side rail). */
  defaultOpen?: boolean;
};

const label = (m: MedicineItem) => `${m.name} ${m.strength}`.trim();

/** "21 Dec 2026" from yyyy-MM-dd without a timezone shift. */
const shortDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

/** The patient's last prescriptions, with one-tap copy of a line or the whole slip. Smart prescribing only. */
const PreviousRxPanel = ({ patientId, practitionerId, medicines, doctorName, onCopyLine, onRepeat, canCopy = true, className, defaultOpen = false }: Props) => {
  const { enabled } = useErxAccess();
  const [list, setList] = useState<PreviousRx[]>([]);
  const [open, setOpen] = useState(defaultOpen);
  const [confirm, setConfirm] = useState<PreviousRx | null>(null);
  const [repeated, setRepeated] = useState<PreviousRx | null>(null);

  // What was repeated belongs to one patient: it is dropped only when the patient changes (or erx goes off),
  // not when the prescribing doctor changes (that just reloads and reorders the list).
  useEffect(() => {
    setRepeated(null);
    setConfirm(null);
  }, [enabled, patientId]);

  useEffect(() => {
    setList([]);
    if (!enabled || !patientId) return;
    let live = true;
    void fetchPreviousPrescriptions(patientId, practitionerId, 5).then((rows) => { if (live) setList(rows); });
    return () => { live = false; };
  }, [enabled, patientId, practitionerId]);

  const current = useMemo(() => toMedicineItems(medicines), [medicines]);
  const diff = useMemo(() => (repeated ? diffMedicines(repeated.medicines, current) : null), [repeated, current]);

  if (!enabled || !patientId || (list.length === 0 && !repeated)) return null;

  const doRepeat = (rx: PreviousRx) => { setRepeated(rx); setConfirm(null); onRepeat(rx); };
  const askRepeat = (rx: PreviousRx) => (current.length > 0 ? setConfirm(rx) : doRepeat(rx));

  return (
    <section aria-label="Previous prescriptions" className={cn("space-y-2 rounded-md border border-border/60 bg-secondary/30 p-3", className)}>
      <button
        type="button"
        className="flex w-full items-center gap-1 text-left text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}
        Previous prescriptions ({list.length})
      </button>

      {open && (
        <ul className="max-h-64 space-y-2 overflow-y-auto">
          {list.map((rx) => (
            <li key={rx.id} className="space-y-1.5 rounded-md border border-border/60 bg-background p-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {shortDate(rx.date)}
                    {doctorName && doctorName(rx.practitioner_id) ? <span className="font-normal text-muted-foreground"> · {drName(doctorName(rx.practitioner_id) as string)}</span> : null}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{rx.diagnosis || "No diagnosis"}</div>
                </div>
                {canCopy && <Button
                  type="button" size="sm" variant="outline" className="h-8 shrink-0"
                  aria-label={`Repeat this prescription from ${shortDate(rx.date)}`}
                  disabled={rx.medicines.length === 0}
                  onClick={() => askRepeat(rx)}
                >
                  <Repeat className="mr-1 h-3.5 w-3.5" aria-hidden /> Repeat this prescription
                </Button>}
              </div>
              {rx.medicines.length === 0 ? (
                <p className="whitespace-pre-line text-xs text-muted-foreground">{rx.medications || "No medicines"}</p>
              ) : (
                <ul className="space-y-1">
                  {rx.medicines.map((m, i) => (
                    <li key={`${m.name}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0">{describeLine(m)}</span>
                      {canCopy && <Button
                        type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2"
                        aria-label={`Copy line ${label(m)}`}
                        onClick={() => onCopyLine(m)}
                      >
                        <Copy className="mr-1 h-3 w-3" aria-hidden /> Copy line
                      </Button>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}

      {repeated && diff && (
        <div role="region" aria-label="Changes since last time" aria-live="polite" className="space-y-1 rounded-md bg-background p-2 text-xs">
          <h4 className="font-semibold">Changes since last time ({shortDate(repeated.date)})</h4>
          {isSameDiff(diff) ? (
            <p className="text-muted-foreground">No changes since last time</p>
          ) : (
            <ul className="space-y-0.5">
              {diff.added.map((m, i) => <li key={`a${i}`}><span className="font-medium">Added:</span> {label(m)}</li>)}
              {diff.removed.map((m, i) => <li key={`r${i}`}><span className="font-medium">Removed:</span> {label(m)}</li>)}
              {diff.changed.map((c, i) => (
                <li key={`c${i}`}>
                  <span className="font-medium">Changed:</span> {describeLine(c.before)} to {describeLine(c.after)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the medicines on this prescription?</AlertDialogTitle>
            <AlertDialogDescription>
              The {current.length} medicine{current.length === 1 ? "" : "s"} already on this prescription will be replaced by the lines from {confirm ? shortDate(confirm.date) : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep mine</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirm) doRepeat(confirm); }}>Replace</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
};

export default PreviousRxPanel;
