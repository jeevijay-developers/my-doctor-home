import { memo } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ONLINE_BOOKING_DEFAULT, SUCCESS_RATE_DEFAULT } from "@/lib/doctorSite/doctorFacts";
import { DEFAULT_QUICK_STATS, AVAILABLE_STAT_ICONS, QuickStatItem, MAX_QUICK_STATS, QUICK_STAT_LABEL_MAX, QUICK_STAT_VALUE_MAX, quickStatVisibility } from "@/lib/quickStats";
import type { UpdateSetting, WebSettings } from "./types";

type Props = {
  settings: WebSettings;
  experienceYears?: number | null;
  canEdit: boolean;
  updateSetting: UpdateSetting;
};

// `settings` here is the slice from useSettingsSlice(QUICK_STATS_KEYS).
const QuickStatsSection = ({ settings, experienceYears, canEdit: canEditWebsite, updateSetting }: Props) => {
  const profile = { experience_years: experienceYears };
  const quickStatsList: QuickStatItem[] =
    settings.quick_stats && Array.isArray(settings.quick_stats) && settings.quick_stats.length > 0
      ? settings.quick_stats
      : DEFAULT_QUICK_STATS;

  const updateStatItem = (idx: number, field: string, val: any) => {
    const updated = [...quickStatsList];
    updated[idx] = { ...updated[idx], [field]: val };
    updateSetting("quick_stats", updated);
  };

  const addStatItem = () => {
    if (quickStatsList.length >= MAX_QUICK_STATS) return;
    // Blank on purpose: a stat with no value stays hidden on the site, so a placeholder never shows as a claim.
    const updated = [
      ...quickStatsList,
      { id: `custom_${Date.now()}`, label: "", value: "", icon: "Award", active: true },
    ];
    updateSetting("quick_stats", updated);
  };

  const moveStatItem = (idx: number, dir: -1 | 1) => {
    const to = idx + dir;
    if (to < 0 || to >= quickStatsList.length) return;
    const updated = [...quickStatsList];
    [updated[idx], updated[to]] = [updated[to], updated[idx]];
    updateSetting("quick_stats", updated);
  };

  const removeStatItem = (idx: number) => {
    const updated = quickStatsList.filter((_, i) => i !== idx);
    updateSetting("quick_stats", updated);
  };

  return (
            <AccordionItem value="stats" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  Quick Stats
                  <Switch checked={settings.show_quick_stats ?? true} onCheckedChange={(v) => updateSetting("show_quick_stats", v)} onClick={(e) => e.stopPropagation()} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="space-y-4 pb-4">
                <p className="text-xs text-muted-foreground">
                  Up to {MAX_QUICK_STATS} highlights shown in the hero of your website, for example "Patients Treated 5,000+". A stat appears once it is switched on and has your own value; "Years Experience" comes from your Profile.
                </p>
                {quickStatsList.map((stat, i) => (
                  <div key={stat.id || i} className="p-3 rounded-lg bg-secondary space-y-3 border border-border/50">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {canEditWebsite && (
                          <div className="flex flex-col">
                            <button type="button" aria-label={`Move stat ${i + 1} up`} disabled={i === 0} onClick={() => moveStatItem(i, -1)} className="text-muted-foreground disabled:opacity-30">
                              <ChevronUp className="h-3 w-3" />
                            </button>
                            <button type="button" aria-label={`Move stat ${i + 1} down`} disabled={i === quickStatsList.length - 1} onClick={() => moveStatItem(i, 1)} className="text-muted-foreground disabled:opacity-30">
                              <ChevronDown className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                        <span className="text-xs font-semibold text-primary">
                          Stat #{i + 1} {stat.id === "experience" && "(Experience)"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          aria-label={`Show stat ${i + 1}`}
                          checked={stat.active !== false}
                          onCheckedChange={(v) => updateStatItem(i, "active", v)}
                          disabled={!canEditWebsite}
                        />
                        {canEditWebsite && (
                          <button type="button" onClick={() => removeStatItem(i)} title="Remove stat" aria-label={`Remove stat ${i + 1}`}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Label</Label>
                        <Input
                          placeholder="e.g. Patients Treated"
                          maxLength={QUICK_STAT_LABEL_MAX}
                          value={stat.label}
                          onChange={(e) => updateStatItem(i, "label", e.target.value)}
                          disabled={!canEditWebsite}
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Value</Label>
                        <Input
                          placeholder={
                            stat.id === "experience"
                              ? `Default: ${profile?.experience_years || 0}+`
                              : stat.id === "booking"
                                ? `Default: ${ONLINE_BOOKING_DEFAULT}`
                                : stat.id === "success"
                                  ? `Default: ${SUCCESS_RATE_DEFAULT}`
                                  : "e.g. 5,000+"
                          }
                          maxLength={QUICK_STAT_VALUE_MAX}
                          value={stat.value}
                          onChange={(e) => updateStatItem(i, "value", e.target.value)}
                          disabled={!canEditWebsite}
                        />
                        {stat.id === "experience" && !stat.value && (
                          <p className="text-[10px] text-muted-foreground mt-0.5">
                            Defaults to onboarding experience ({profile?.experience_years || 0}+). Type to override.
                          </p>
                        )}
                      </div>
                    </div>

                    <div>
                      <Label className="text-xs">Icon</Label>
                      <Select
                        value={stat.icon || "Users"}
                        onValueChange={(v) => updateStatItem(i, "icon", v)}
                        disabled={!canEditWebsite}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {AVAILABLE_STAT_ICONS.map((ic) => (
                            <SelectItem key={ic.value} value={ic.value}>
                              <div className="flex items-center gap-2">
                                <ic.icon className="h-4 w-4 text-royal" />
                                <span>{ic.label}</span>
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {(() => {
                      const vis = quickStatVisibility(stat, { sectionOn: settings.show_quick_stats ?? true, experienceYears: profile?.experience_years });
                      return (
                        <p className={`text-[11px] ${vis.shown ? "text-success" : "text-muted-foreground"}`}>{vis.reason}</p>
                      );
                    })()}
                  </div>
                ))}

                {canEditWebsite && (
                  <Button size="sm" variant="outline" onClick={addStatItem} disabled={quickStatsList.length >= MAX_QUICK_STATS}>
                    <Plus className="h-3 w-3 mr-1" /> Add Quick Stat
                    {quickStatsList.length >= MAX_QUICK_STATS && ` (max ${MAX_QUICK_STATS})`}
                  </Button>
                )}
              </AccordionContent>
            </AccordionItem>
  );
};

export default memo(QuickStatsSection);
