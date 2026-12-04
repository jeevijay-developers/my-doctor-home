import { memo } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DigitsInput } from "@/components/ui/digits-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { DEFAULT_ADVANCE_BOOKING_DAYS } from "@/lib/timeSlots";
import type { UpdateSetting, WebSettings } from "./types";

type Props = { settings: WebSettings; canEdit: boolean; updateSetting: UpdateSetting };

// `settings` here is the slice from useSettingsSlice(BOOKING_KEYS), so unrelated edits do not re-render it.
const BookingSection = ({ settings, canEdit: canEditWebsite, updateSetting }: Props) => (
            <AccordionItem value="booking" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">Booking Settings</AccordionTrigger>
              <AccordionContent className="space-y-3 pb-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Advance Booking (days)</Label>
                    <DigitsInput
                      maxLength={3}
                      value={settings.booking_advance_days ?? DEFAULT_ADVANCE_BOOKING_DAYS}
                      onChange={(e) => updateSetting("booking_advance_days", e.target.value === "" ? "" : Number(e.target.value))}
                      className="h-10"
                    />
                    <p className="text-[11px] text-muted-foreground">How far ahead patients can book (1–365 days).</p>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Label>Require Online Payment</Label>
                  <Switch checked={settings.require_payment ?? false} onCheckedChange={(v) => updateSetting("require_payment", v)} disabled={!canEditWebsite} />
                </div>
                <div className="flex items-center justify-between">
                  <Label>Auto-Confirm Bookings</Label>
                  <Switch checked={settings.auto_confirm ?? true} onCheckedChange={(v) => updateSetting("auto_confirm", v)} />
                </div>
                <div>
                  <Label>Buffer Between Appointments (min)</Label>
                  <Select value={String(settings.buffer_minutes || 0)} onValueChange={(v) => updateSetting("buffer_minutes", Number(v))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">None</SelectItem>
                      <SelectItem value="5">5 min</SelectItem>
                      <SelectItem value="10">10 min</SelectItem>
                      <SelectItem value="15">15 min</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </AccordionContent>
            </AccordionItem>
);

export default memo(BookingSection);
