import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ScheduleChoice } from "@/lib/rx/patientSchedule";
import { SCHEDULE_CHOICE_LABELS } from "@/lib/rx/scheduleChoice";

type Props = { id: string; value: ScheduleChoice | null; onChange: (choice: ScheduleChoice | null) => void };

/** Off / English / Hindi / English + Hindi: whether a patient schedule is printed under the medicines. */
const PatientScheduleSelect = ({ id, value, onChange }: Props) => (
  <div className="space-y-1.5">
    <Label htmlFor={id}>Patient schedule</Label>
    <Select value={value ?? "off"} onValueChange={(v) => onChange(v === "off" ? null : (v as ScheduleChoice))}>
      <SelectTrigger id={id} aria-label="Patient schedule" className="h-10 sm:max-w-xs"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="off">Off</SelectItem>
        {(Object.keys(SCHEDULE_CHOICE_LABELS) as ScheduleChoice[]).map((c) => (
          <SelectItem key={c} value={c}>{SCHEDULE_CHOICE_LABELS[c]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
    <p className="text-xs text-muted-foreground">Printed under the medicines on the slip and the patient's link.</p>
  </div>
);

export default PatientScheduleSelect;
