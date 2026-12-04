import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { clinicToday } from "@/lib/queue";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import PractitionerSelect from "../PractitionerSelect";
import { syncZoom, type Appointment } from "./shared";

type Props = {
  /** The appointment being moved; null keeps the dialog closed. */
  appointment: Appointment | null;
  onClose: () => void;
  /** Called after a successful save (the page reloads its list). */
  onSaved: () => void;
  isMulti: boolean;
  isDoctorLogin: boolean;
  writeDisabled: boolean;
};

const RescheduleDialog = ({ appointment: rescheduling, onClose, onSaved, isMulti, isDoctorLogin, writeDisabled }: Props) => {
  const [rescheduleForm, setRescheduleForm] = useState<{ date: string; time_slot: string; practitioner_id: string | null }>({ date: "", time_slot: "", practitioner_id: null });

  // Starts from the appointment's own values every time a (new) appointment is opened.
  useEffect(() => {
    if (rescheduling) {
      setRescheduleForm({ date: rescheduling.date, time_slot: rescheduling.time_slot ?? "", practitioner_id: rescheduling.practitioner_id ?? null });
    }
  }, [rescheduling]);

  const todayStr = clinicToday();

  // The database refuses a same-day change of doctor outside the queue (USE_QUEUE_TRANSFER),
  // so the dialog says so up front instead of failing on Save.
  const rescheduleDoctorChanged = isMulti && !!rescheduling && rescheduleForm.practitioner_id !== (rescheduling.practitioner_id ?? null);
  const rescheduleNeedsTransfer = rescheduleDoctorChanged && rescheduleForm.date === clinicToday();

  const submitReschedule = async () => {
    if (!rescheduling) return;
    if (!rescheduleForm.time_slot) { toast.error("Please select a time slot"); return; }
    if (rescheduleNeedsTransfer) { toast.error(practitionerErrorMessage("USE_QUEUE_TRANSFER")); return; }
    const { error } = await supabase.from("appointments").update({
      date: rescheduleForm.date, time_slot: rescheduleForm.time_slot,
      ...(isMulti && !isDoctorLogin && rescheduleForm.practitioner_id ? { practitioner_id: rescheduleForm.practitioner_id } : {}),
      reschedule_count: (rescheduling.reschedule_count ?? 0) + 1,
    } as any).eq("id", rescheduling.id);
    if (error) {
      toast.error(error.message.includes("SLOT_FULL") ? "That slot is full." : practitionerErrorMessage(error.message) ?? "Could not reschedule.");
      return;
    }
    // Keep Zoom in sync when the underlying appointment moves.
    if (rescheduling.zoom_meeting_id) {
      await syncZoom(rescheduling.id, "update");
    }
    onClose();
    onSaved();
    toast.success("Appointment rescheduled");
  };

  return (
    <Dialog open={!!rescheduling} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Reschedule Appointment</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {isMulti && !isDoctorLogin && (
            <div className="space-y-1.5">
              <Label htmlFor="reschedule-doctor">Doctor</Label>
              <PractitionerSelect id="reschedule-doctor" options="bookable" includeIds={rescheduling?.practitioner_id ? [rescheduling.practitioner_id] : undefined} value={rescheduleForm.practitioner_id} onChange={(id) => setRescheduleForm({ ...rescheduleForm, practitioner_id: id })} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="reschedule-date">Date</Label>
            <Input id="reschedule-date" type="date" min={todayStr} value={rescheduleForm.date} onChange={(e) => setRescheduleForm({ ...rescheduleForm, date: e.target.value })} className="h-10" />
          </div>
          <div className="space-y-1.5">
            <Label>Time</Label>
            <Input type="time" value={rescheduleForm.time_slot} onChange={(e) => setRescheduleForm({ ...rescheduleForm, time_slot: e.target.value })} className="h-10" />
          </div>
          {rescheduleNeedsTransfer && (
            <p className="text-xs text-muted-foreground" role="status">{practitionerErrorMessage("USE_QUEUE_TRANSFER")}</p>
          )}
          <Button onClick={submitReschedule} disabled={writeDisabled || rescheduleNeedsTransfer} className="w-full h-10 bg-royal hover:bg-royal/90">Save New Slot</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default RescheduleDialog;
