import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { writeOffErrorMessage, writeOffExpired } from "@/lib/pharmacy/inventoryList";

/** Confirms taking expired batches off the shelf. `summary` is shown to the user before they commit. */
const WriteOffDialog = ({
  batchIds, summary, onClose, onDone,
}: { batchIds: string[] | null; summary: string; onClose: () => void; onDone: (changed: number) => void }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!batchIds) return;
    setSaving(true);
    setError(null);
    try {
      onDone(await writeOffExpired(batchIds));
    } catch (e) {
      setError(writeOffErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open={!!batchIds} onOpenChange={(o) => !o && !saving && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Write off expired stock?</AlertDialogTitle>
          <AlertDialogDescription>
            {summary} The stock is set to zero and each batch gets a "written off" entry in its history. This cannot be undone, but every change stays on record.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={() => void run()} disabled={saving}>{saving ? "Writing off..." : "Write off"}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default WriteOffDialog;
