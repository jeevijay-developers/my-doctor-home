import { useRef, useState } from "react";
import { ChevronDown, ChevronRight, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useErxAccess } from "@/hooks/useErxAccess";
import { addFavoriteToForm, buildSetPayload, setPayloadProblem, type RxFavorite, type RxSet, type SetFormFields } from "@/lib/rx/sets";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { doseText } from "@/lib/rx/medicineLine";
import { usualKey } from "@/lib/rx/usual";
import { validateMedicines, type MedicineFormItem } from "../rxShared";
import SaveSetDialog from "./SaveSetDialog";
import SuggestionStrip from "./SuggestionStrip";
import type { RxSetsApi } from "./useRxSets";

type Props = {
  api: RxSetsApi;
  /** The slip as typed so far; "Save current slip as set" keeps these. */
  medicines: MedicineFormItem[];
  form: SetFormFields & { date: string };
  onAddFavorite: (fav: RxFavorite) => void;
  onApplySet: (set: RxSet) => void;
  /** Ctrl+Z after a favourite was added: take that line out again. Absent: nothing to undo in the form. */
  onUndoFavorite?: (fav: RxFavorite) => boolean | void;
  className?: string;
  defaultOpen?: boolean;
};

/** Favourite medicines (one tap) and saved sets above the medicine rows. Smart prescribing only. */
const QuickAddPanel = ({ api, medicines, form, onAddFavorite, onApplySet, onUndoFavorite, className, defaultOpen }: Props) => {
  const { enabled } = useErxAccess();
  const lastAdded = useRef<RxFavorite | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  // defaultOpen given = the panel can be folded away (the new-prescription page); absent = always open, as before.
  const foldable = defaultOpen !== undefined;
  const [open, setOpen] = useState(defaultOpen ?? true);
  const bodyHidden = foldable && !open;
  const [pendingDelete, setPendingDelete] = useState<{ kind: "favourite" | "set"; id: string; label: string } | null>(null);
  if (!enabled) return null;
  // Two favourites of one medicine can differ only in their dose: show the dose so a tap is never a guess.
  const labelCount = new Map<string, number>();
  for (const f of api.favorites) labelCount.set(f.label, (labelCount.get(f.label) ?? 0) + 1);
  const nameOf = (f: RxFavorite) => {
    if ((labelCount.get(f.label) ?? 0) < 2) return f.label;
    const instruction = f.line.instruction ? `, ${f.line.instruction}` : "";
    return `${f.label} (${doseText(f.line)}${instruction})`;
  };
  if (!api.canWrite && api.favorites.length === 0 && api.sets.length === 0) return null;

  const remove = async (kind: "favourite" | "set", id: string) => {
    const err = await (kind === "favourite" ? api.removeFavorite(id) : api.removeSet(id));
    if (err) toast.error(err);
  };

  const payload = buildSetPayload(medicines, form);

  return (
    <section aria-label="Quick add" className={cn("space-y-2 rounded-md border border-border/60 bg-secondary/30 p-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {foldable ? (
          <h3 className="text-xs font-semibold text-foreground">
            <button
              type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
              className="flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}
              Quick add
            </button>
          </h3>
        ) : (
          <h3 className="text-xs font-semibold text-foreground">Quick add</h3>
        )}
        {api.canWrite && (
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setSaveOpen(true)}>
            Save current slip as set
          </Button>
        )}
      </div>

      {api.favorites.length > 0 && (
        <div className={cn("space-y-1", bodyHidden && "hidden")}>
          <p className="text-xs text-muted-foreground">Favourites</p>
          <SuggestionStrip
            label="Favourite medicines"
            context="favourite"
            items={api.favorites.map((f) => ({ id: f.id, label: nameOf(f), medKey: usualKey(f.line), icon: <Star className="h-3 w-3" aria-hidden /> }))}
            onAccept={(id) => {
              const f = api.favorites.find((x) => x.id === id);
              if (!f) return false;
              // A favourite already on the slip adds nothing: the form says so; it is not an accept.
              const adds = addFavoriteToForm(f.line, medicines).added > 0;
              onAddFavorite(f);
              if (adds) lastAdded.current = f;
              return adds;
            }}
            onDismiss={() => undefined}
            // No undo is offered (or announced) unless the form can really take the line out again.
            onUndo={onUndoFavorite ? () => { const f = lastAdded.current; lastAdded.current = null; return f ? onUndoFavorite(f) : false; } : undefined}
            renderExtra={(it) => {
              const f = api.favorites.find((x) => x.id === it.id);
              return f && api.canDelete(f) ? (
                <button
                  type="button"
                  className="mr-1 flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:text-destructive"
                  aria-label={`Delete favourite ${it.label}`}
                  onClick={() => setPendingDelete({ kind: "favourite", id: f.id, label: it.label })}
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
                </button>
              ) : null;
            }}
          />
        </div>
      )}

      {api.sets.length > 0 && (
        <div className={cn("space-y-1", bodyHidden && "hidden")}>
          <p className="text-xs text-muted-foreground">Sets</p>
          <ul className="max-h-40 space-y-1 overflow-y-auto">
            {api.sets.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2 py-1.5">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{s.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {s.payload.medicines.length} medicine{s.payload.medicines.length === 1 ? "" : "s"}
                    {s.diagnosis_tags.length > 0 ? ` · ${s.diagnosis_tags.join(", ")}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" size="sm" variant="outline" className="h-8" aria-label={`Apply set ${s.name}`} onClick={() => onApplySet(s)}>
                    Apply
                  </Button>
                  {api.canDelete(s) && (
                    <Button
                      type="button" size="sm" variant="ghost" className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                      aria-label={`Delete set ${s.name}`} onClick={() => setPendingDelete({ kind: "set", id: s.id, label: s.name })}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => { if (!o) setPendingDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete?.kind} {pendingDelete?.label}?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (pendingDelete) void remove(pendingDelete.kind, pendingDelete.id); }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {api.canWrite && (
        <SaveSetDialog
          key={saveOpen ? "open" : "closed"}
          open={saveOpen}
          onOpenChange={setSaveOpen}
          payload={payload}
          blocked={validateMedicines(medicines) ?? setPayloadProblem(payload)}
          canClinicWide={api.canClinicWide}
          hasDoctor={!!api.practitionerId}
          onSave={async (input) => {
            const err = await api.addSet(input);
            if (!err) toast.success("Set saved");
            return err;
          }}
        />
      )}
    </section>
  );
};

export default QuickAddPanel;
