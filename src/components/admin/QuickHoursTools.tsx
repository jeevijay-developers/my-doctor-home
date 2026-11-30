import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ALL_DAYS, HOURS_PRESETS, WEEKDAYS, applySessions, closeAllDays, copyDayHours, type HoursRow,
} from "@/lib/workingHoursTools";

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

interface Props<T extends HoursRow> {
  rows: T[];
  onChange: (rows: T[]) => void;
  onReset?: () => void;
  disabled?: boolean;
}

// Shortcuts so a week of hours is not typed day by day. Only edits the rows in memory;
// saving works exactly as before.
const QuickHoursTools = <T extends HoursRow>({ rows, onChange, onReset, disabled }: Props<T>) => {
  const [selected, setSelected] = useState<number[]>(WEEKDAYS);
  const [source, setSource] = useState("1");
  const toggle = (d: number) => setSelected((s) => (s.includes(d) ? s.filter((x) => x !== d) : [...s, d]));
  const none = selected.length === 0;

  return (
    <div className="p-3 rounded-lg border border-border space-y-3" aria-label="Quick hours tools">
      <p className="text-xs font-medium text-primary">Quick tools</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days to change">
        {ORDER.map((d) => (
          <Button
            key={d}
            type="button"
            size="sm"
            variant={selected.includes(d) ? "default" : "outline"}
            className="h-7 px-2.5 text-xs"
            aria-pressed={selected.includes(d)}
            disabled={disabled}
            onClick={() => toggle(d)}
          >
            {SHORT[d]}
          </Button>
        ))}
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => setSelected(WEEKDAYS)}>Mon-Fri</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => setSelected(ALL_DAYS)}>All days</Button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Apply a common schedule to the selected days</Label>
          <Select
            value=""
            disabled={disabled || none}
            onValueChange={(id) => {
              const p = HOURS_PRESETS.find((x) => x.id === id);
              if (p) onChange(applySessions(rows, selected, p.sessions));
            }}
          >
            <SelectTrigger className="h-9" aria-label="Schedule preset"><SelectValue placeholder="Choose a schedule" /></SelectTrigger>
            <SelectContent>
              {HOURS_PRESETS.map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Copy one day's hours to the selected days</Label>
          <div className="flex gap-2">
            <Select value={source} onValueChange={setSource} disabled={disabled}>
              <SelectTrigger className="h-9" aria-label="Copy from day"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ORDER.map((d) => <SelectItem key={d} value={String(d)}>{SHORT[d]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" size="sm" variant="outline" className="h-9" disabled={disabled || none} onClick={() => onChange(copyDayHours(rows, Number(source), selected))}>
              Copy
            </Button>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange(closeAllDays(rows))}>Mark all closed</Button>
        {onReset && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onReset}>Reset to saved</Button>}
      </div>
    </div>
  );
};

export default QuickHoursTools;
