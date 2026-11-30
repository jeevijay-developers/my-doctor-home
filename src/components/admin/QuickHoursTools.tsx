import { useState } from "react";
import { Ban, Copy, RotateCcw, Zap } from "lucide-react";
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
    <div className="rounded-xl border border-border bg-card p-4 space-y-4" aria-label="Quick hours tools">
      {/* Header: title + selection shortcuts */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-primary" aria-hidden="true" />
          <p className="text-sm font-semibold text-foreground">Quick tools</p>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary" disabled={disabled} onClick={() => setSelected(WEEKDAYS)}>Mon–Fri</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs text-primary" disabled={disabled} onClick={() => setSelected(ALL_DAYS)}>All days</Button>
        </div>
      </div>

      {/* Day picker: seven equal chips on one row */}
      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">
          Days to change <span className="text-foreground font-medium">· {selected.length} selected</span>
        </Label>
        <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Days to change">
          {ORDER.map((d) => (
            <Button
              key={d}
              type="button"
              size="sm"
              variant={selected.includes(d) ? "default" : "outline"}
              className="h-8 w-full px-0 text-xs"
              aria-pressed={selected.includes(d)}
              disabled={disabled}
              onClick={() => toggle(d)}
            >
              {SHORT[d]}
            </Button>
          ))}
        </div>
      </div>

      {/* Actions: one full-width row each so labels and controls always line up */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Apply a common schedule to the selected days</Label>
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
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Copy one day's hours to the selected days</Label>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Select value={source} onValueChange={setSource} disabled={disabled}>
              <SelectTrigger className="h-9" aria-label="Copy from day"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ORDER.map((d) => <SelectItem key={d} value={String(d)}>{SHORT[d]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" size="sm" variant="outline" className="h-9 px-4 gap-1.5" disabled={disabled || none} onClick={() => onChange(copyDayHours(rows, Number(source), selected))}>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy
            </Button>
          </div>
        </div>
      </div>

      {/* Footer actions: equal-width pair, separated from the tools above */}
      <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
        <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" disabled={disabled} onClick={() => onChange(closeAllDays(rows))}>
          <Ban className="h-3.5 w-3.5" aria-hidden="true" /> Mark all closed
        </Button>
        {onReset && (
          <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" disabled={disabled} onClick={onReset}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset to saved
          </Button>
        )}
      </div>
    </div>
  );
};

export default QuickHoursTools;
