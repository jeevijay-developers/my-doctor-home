import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedIds: Set<string>;
  /** Called after a successful delete (page closes the dialog, clears the selection, reloads). */
  onDeleted: () => void;
};

const BulkDeleteDialog = ({ open, onOpenChange, selectedIds, onDeleted }: Props) => {
  const [bulkConfirmText, setBulkConfirmText] = useState("");

  const bulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    const { error } = await supabase.from("appointments").delete().in("id", ids);
    if (error) { toast.error("Could not delete appointments"); return; }
    toast.success(`${ids.length} appointment${ids.length === 1 ? "" : "s"} deleted`);
    setBulkConfirmText("");
    onDeleted();
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => { onOpenChange(o); if (!o) setBulkConfirmText(""); }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {selectedIds.size} appointment{selectedIds.size === 1 ? "" : "s"}?</AlertDialogTitle>
          <AlertDialogDescription>
            This action cannot be undone. Patient records will remain, but these appointments will be permanently removed.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {selectedIds.size >= 10 && (
          <div className="space-y-1.5">
            <Label className="text-xs">
              To confirm, type <span className="font-mono font-semibold">{selectedIds.size}</span> below:
            </Label>
            <Input
              value={bulkConfirmText}
              onChange={(e) => setBulkConfirmText(e.target.value)}
              placeholder={String(selectedIds.size)}
              className="h-10"
              autoFocus
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={selectedIds.size >= 10 && bulkConfirmText.trim() !== String(selectedIds.size)}
            className="bg-destructive hover:bg-destructive/90 text-destructive-foreground disabled:opacity-50"
            onClick={(e) => { e.preventDefault(); bulkDelete(); }}
          >
            Delete {selectedIds.size}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default BulkDeleteDialog;
