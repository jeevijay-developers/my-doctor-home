import { memo } from "react";
import { Link } from "react-router-dom";
import { Clock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import QuickHoursTools from "@/components/admin/QuickHoursTools";
import { SLOT_DURATION_OPTIONS, DEFAULT_SLOT_DURATION_MINUTES } from "@/lib/timeSlots";
import type { UpdateSetting, WorkingHour } from "./types";

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Props = {
  slotDuration: number | undefined;
  workingHours: WorkingHour[];
  setWorkingHours: React.Dispatch<React.SetStateAction<WorkingHour[]>>;
  isMulti: boolean;
  canEdit: boolean;
  updateSetting: UpdateSetting;
  updateWorkingHour: (dayIdx: number, key: string, value: any) => void;
  onReset: () => void;
};

const HoursSection = ({ slotDuration, workingHours, setWorkingHours, isMulti, canEdit: canEditWebsite, updateSetting, updateWorkingHour, onReset }: Props) => (
            <AccordionItem value="hours" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  <span className="flex items-center gap-2"><Clock className="h-4 w-4" /> Working Hours</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="space-y-3 pb-4">
                <div className="p-3 rounded-lg bg-secondary space-y-1.5">
                  <Label className="text-xs">Appointment Slot Duration</Label>
                  <Select
                    value={String(slotDuration ?? DEFAULT_SLOT_DURATION_MINUTES)}
                    onValueChange={(v) => updateSetting("slot_duration_minutes", Number(v))}
                    disabled={!canEditWebsite}
                  >
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SLOT_DURATION_OPTIONS.map((mins) => (
                        <SelectItem key={mins} value={String(mins)}>{mins} minutes</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    How far apart patient appointment slots are on your booking page.
                  </p>
                </div>
                {isMulti ? (
                  <p className="p-3 rounded-lg bg-secondary text-xs text-muted-foreground">
                    Each doctor's hours are set on the{" "}
                    <Link to="/admin/doctors" className="font-medium text-royal underline underline-offset-2">Doctors page</Link>.
                  </p>
                ) : (<>
                <QuickHoursTools
                  rows={workingHours}
                  onChange={setWorkingHours}
                  disabled={!canEditWebsite}
                  onReset={onReset}
                />
                {dayNames.map((day, idx) => {
                  const wh = workingHours.find((h) => h.day_of_week === idx);
                  if (!wh) return null;
                  return (
                    <div key={idx} className="p-3 rounded-lg bg-secondary space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-primary">{day}</span>
                        <Switch checked={wh.is_open} onCheckedChange={(v) => updateWorkingHour(idx, "is_open", v)} />
                      </div>
                      {wh.is_open && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div><Label className="text-xs">Morning Start</Label><Input type="time" value={wh.start_time || ""} onChange={(e) => updateWorkingHour(idx, "start_time", e.target.value)} /></div>
                            <div><Label className="text-xs">Morning End</Label><Input type="time" value={wh.end_time || ""} onChange={(e) => updateWorkingHour(idx, "end_time", e.target.value)} /></div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div><Label className="text-xs">Evening Start</Label><Input type="time" value={wh.start_time_2 || ""} onChange={(e) => updateWorkingHour(idx, "start_time_2", e.target.value || null)} /></div>
                            <div><Label className="text-xs">Evening End</Label><Input type="time" value={wh.end_time_2 || ""} onChange={(e) => updateWorkingHour(idx, "end_time_2", e.target.value || null)} /></div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                </>)}
              </AccordionContent>
            </AccordionItem>
);

export default memo(HoursSection);
