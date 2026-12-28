import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseTags, SET_MAX_MEDICINES, type SetPayload } from "@/lib/rx/sets";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the set will contain, read from the form when the dialog opens. */
  payload: SetPayload;
  /** The owner may keep a set for the whole clinic; a doctor login only for itself. */
  canClinicWide: boolean;
  /** True when a prescribing doctor is chosen, so "this doctor" is a real choice. */
  hasDoctor: boolean;
  /** Why the slip cannot be kept as a set yet (unfinished or too long); saving is refused while it is set. */
  blocked?: string | null;
  /** Resolves to an error message, or null when saved. */
  onSave: (input: { name: string; tags: string[]; payload: SetPayload; clinicWide: boolean }) => Promise<string | null>;
};

/** "Save current slip as set": a name, diagnosis tags, and the form's medicines and advice. */
const SaveSetDialog = ({ open, onOpenChange, payload, canClinicWide, hasDoctor, blocked = null, onSave }: Props) => {
  const [name, setName] = useState("");
  const [tags, setTags] = useState("");
  const [wide, setWide] = useState(!hasDoctor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const count = payload.medicines.length;
  const tooMany = count > SET_MAX_MEDICINES;

  const submit = async () => {
    if (blocked) { setError(blocked); return; }
    if (!name.trim()) { setError("Enter a name for the set."); return; }
    if (count === 0) { setError("Add at least one medicine first."); return; }
    if (tooMany) { setError(`A set holds at most ${SET_MAX_MEDICINES} medicines.`); return; }
    setBusy(true);
    setError(null);
    const err = await onSave({ name: name.trim(), tags: parseTags(tags), payload, clinicWide: canClinicWide && (wide || !hasDoctor) });
    setBusy(false);
    if (err) { setError(err); return; }
    setName("");
    setTags("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save current slip as set</DialogTitle>
          <DialogDescription>
            {count} medicine{count === 1 ? "" : "s"}{payload.advice || payload.diet_advice || payload.lifestyle_advice ? " and your advice" : ""} will be kept for next time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="rx-set-name">Set name</Label>
            <Input id="rx-set-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Viral fever" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rx-set-tags">Diagnosis tags</Label>
            <Input id="rx-set-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. fever, viral infection" />
            <p className="text-xs text-muted-foreground">Separate with commas. Up to 10.</p>
          </div>
          {canClinicWide && hasDoctor && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} />
              Share with the whole clinic
            </label>
          )}
          <p role="alert" aria-live="polite" className="min-h-4 text-xs text-destructive">{error ?? blocked}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" className="bg-royal hover:bg-royal/90" disabled={busy} onClick={submit}>Save set</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default SaveSetDialog;
