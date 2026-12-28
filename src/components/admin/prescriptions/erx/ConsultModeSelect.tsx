import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { CONSULT_MODE_LABELS, CONSULT_MODES, type ConsultMode } from "../rxShared";

const UNSET = "__unset";

type Props = { id: string; value: ConsultMode | ""; onChange: (v: ConsultMode | "") => void };

/** How the consultation took place. Only shown when smart prescribing is on. */
const ConsultModeSelect = ({ id, value, onChange }: Props) => (
  <div className="space-y-1.5">
    <Label htmlFor={id}>Consultation type</Label>
    <Select value={value || UNSET} onValueChange={(v) => onChange(v === UNSET ? "" : (v as ConsultMode))}>
      <SelectTrigger id={id} aria-label="Consultation type" className="h-10"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={UNSET}>Not set</SelectItem>
        {CONSULT_MODES.map((m) => <SelectItem key={m} value={m}>{CONSULT_MODE_LABELS[m]}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>
);

export default ConsultModeSelect;
