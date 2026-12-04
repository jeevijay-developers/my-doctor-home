import { memo } from "react";
import { GripVertical, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DigitsInput } from "@/components/ui/digits-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import type { ActiveDoctor, Service, UpdateSetting } from "./types";

type Props = {
  services: Service[];
  showServices: boolean | undefined;
  canEdit: boolean;
  isMulti: boolean;
  activeList: ActiveDoctor[];
  updateSetting: UpdateSetting;
  onUpdate: (idx: number, key: string, value: any) => void;
  onRemove: (idx: number) => void;
  onAdd: () => void;
};

const ServicesSection = ({ services, showServices, canEdit: canEditWebsite, isMulti, activeList, updateSetting, onUpdate: updateService, onRemove: removeService, onAdd: addService }: Props) => {
  // Team clinics label the section switches (a screen reader otherwise hears an unnamed switch); single-doctor pages stay as they were.
  const teamLabel = (label: string) => (isMulti ? { "aria-label": label } : {});
  return (
            <AccordionItem value="services" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  Services
                  <Switch {...teamLabel("Show services section")} checked={showServices ?? true} onCheckedChange={(v) => updateSetting("show_services", v)} onClick={(e) => e.stopPropagation()} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="space-y-4 pb-4">
                {services.map((s, i) => (
                  <div key={i} className="p-3 rounded-lg bg-secondary space-y-2">
                    <div className="flex items-center justify-between">
                      <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <div className="flex items-center gap-2">
                        <Switch aria-label={`Show service ${s.name || i + 1}`} checked={s.active} onCheckedChange={(v) => updateService(i, "active", v)} disabled={!canEditWebsite} />
                        {canEditWebsite && (
                          <button type="button" onClick={() => removeService(i)} aria-label={`Remove service ${s.name || i + 1}`}><Trash2 className="h-4 w-4 text-destructive" /></button>
                        )}
                      </div>
                    </div>
                    <Input placeholder="Service name" value={s.name} onChange={(e) => updateService(i, "name", e.target.value)} />
                    <Input placeholder="Description" value={s.description} onChange={(e) => updateService(i, "description", e.target.value)} />
                    {isMulti && s.offeredBy && (
                      <div role="group" aria-label="Offered by" className="space-y-1">
                        <Label className="text-xs">Offered by</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {(() => {
                            const chip = "rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-60";
                            const on = "border-primary bg-primary text-primary-foreground";
                            const off = "border-input bg-background text-foreground hover:bg-accent";
                            const picked = s.offeredBy.filter((id) => activeList.some((d) => d.id === id));
                            // Mapped, but only to doctors who are no longer active: not the same as "all doctors".
                            const onlyInactive = s.offeredBy.length > 0 && picked.length === 0;
                            return (
                              <>
                                <button type="button" aria-pressed={picked.length === 0 && !onlyInactive} disabled={!canEditWebsite}
                                  className={`${chip} ${picked.length === 0 && !onlyInactive ? on : off}`}
                                  onClick={() => updateService(i, "offeredBy", [])}>All doctors</button>
                                {activeList.map((d) => {
                                  const sel = picked.includes(d.id);
                                  return (
                                    <button key={d.id} type="button" aria-pressed={sel} disabled={!canEditWebsite}
                                      className={`${chip} ${sel ? on : off}`}
                                      onClick={() => updateService(i, "offeredBy", sel ? picked.filter((x) => x !== d.id) : [...picked, d.id])}>
                                      {d.display_name}
                                    </button>
                                  );
                                })}
                              </>
                            );
                          })()}
                        </div>
                        {s.offeredBy.length > 0 && !s.offeredBy.some((id) => activeList.some((d) => d.id === id)) && (
                          <p role="alert" className="text-xs text-warning">Only offered by doctors who are no longer active — patients can't book it.</p>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <Label className="text-xs">Type</Label>
                        <Select value={s.type} onValueChange={(v) => updateService(i, "type", v)} disabled={!canEditWebsite}>
                          <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="clinic">Clinic</SelectItem><SelectItem value="online">Online</SelectItem><SelectItem value="both">Both</SelectItem></SelectContent>
                        </Select>
                      </div>
                      <div><Label className="text-xs">Duration</Label><DigitsInput maxLength={3} placeholder="0" value={s.duration || ""} onChange={(e) => updateService(i, "duration", e.target.value === "" ? 0 : Number(e.target.value))} disabled={!canEditWebsite} /></div>
                      <div><Label className="text-xs">Price (₹)</Label><AmountInput placeholder="500" value={s.price ?? ""} onChange={(e) => updateService(i, "price", e.target.value === "" ? 0 : Number(e.target.value))} disabled={!canEditWebsite} /></div>
                    </div>
                  </div>
                ))}
                {canEditWebsite && (
                  <Button size="sm" variant="outline" onClick={addService}><Plus className="h-3 w-3 mr-1" /> Add Service</Button>
                )}
              </AccordionContent>
            </AccordionItem>
  );
};

export default memo(ServicesSection);
