import { memo } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { PhoneInput } from "@/components/ui/phone-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { PhotoField, type UploadState } from "@/components/admin/ClinicSiteSections";
import { isValidIndianPhone, phoneErrorMessage } from "@/lib/phone";
import { AVAILABLE_STAT_ICONS } from "@/lib/quickStats";
import type { AutomaticHeroText } from "@/lib/doctorSite/heroSettings";
import type { UpdateSetting, WebSettings } from "./types";

type Props = {
  settings: WebSettings;
  autoHero: AutomaticHeroText;
  heroDiffersFromAutomatic: boolean;
  onResetHero: () => void;
  fullName?: string | null;
  canEdit: boolean;
  isStaff: boolean;
  phone: string;
  setPhone: (v: string) => void;
  updateSetting: UpdateSetting;
  heroUpload: UploadState;
  setHeroUpload: (s: UploadState) => void;
  onHeroPhoto: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onHeroRetry: () => void;
};

// `settings` here is the slice from useSettingsSlice(HERO_KEYS).
const HeroSection = ({
  settings, autoHero, heroDiffersFromAutomatic, onResetHero: resetHeroToAutomatic, fullName, canEdit: canEditWebsite, isStaff,
  phone, setPhone, updateSetting, heroUpload, setHeroUpload, onHeroPhoto: handleHeroPhotoUpload, onHeroRetry: retryHeroUpload,
}: Props) => (
            <AccordionItem value="hero" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">Hero Banner</AccordionTrigger>
              <AccordionContent className="space-y-4 pb-4">
                <p className="text-xs text-muted-foreground">
                  The first thing patients see. Each box shows the text your website uses right now; change it to use your own wording. Text that matches the automatic wording is saved as automatic. Save to publish.
                </p>
                {canEditWebsite && (
                  <Button type="button" size="sm" variant="outline" onClick={resetHeroToAutomatic} disabled={!heroDiffersFromAutomatic}>
                    <RotateCcw className="h-3 w-3 mr-1" /> Reset to automatic
                  </Button>
                )}

                <PhotoField
                  label="Hero Photo" kind="photo" url={settings.hero_photo_url} alt={`Photo of ${fullName || "the doctor"}`} canEdit={canEditWebsite} fit="cover"
                  onUpload={handleHeroPhotoUpload} onRetry={retryHeroUpload} upload={heroUpload}
                  onRemove={() => { setHeroUpload({ status: "idle" }); updateSetting("hero_photo_url", null); }}
                  note="Only used in the hero banner. Your Profile photo is not used here. JPG, PNG or WebP, up to 5 MB."
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">Headline — Line 1</Label>
                    <Input
                      placeholder={autoHero.hero_headline_line1 || "Your name"}
                      value={settings.hero_headline_line1 ?? ""}
                      onChange={(e) => updateSetting("hero_headline_line1", e.target.value)}
                      disabled={!canEditWebsite}
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Headline — Line 2 (highlighted)</Label>
                    <Input
                      placeholder="e.g. for your whole family"
                      value={settings.hero_headline_line2 ?? ""}
                      onChange={(e) => updateSetting("hero_headline_line2", e.target.value)}
                      disabled={!canEditWebsite}
                    />
                  </div>
                </div>
                <p className="-mt-2 text-[10px] text-muted-foreground">By default your name is the headline. Line 2 is shown in italics.</p>

                <div>
                  <Label className="text-xs">Description</Label>
                  <Textarea
                    placeholder={autoHero.hero_description}
                    value={settings.hero_description ?? ""}
                    onChange={(e) => updateSetting("hero_description", e.target.value)}
                    rows={2}
                    disabled={!canEditWebsite}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">Location Label</Label>
                    <Input
                      placeholder={autoHero.hero_location_label}
                      value={settings.hero_location_label ?? ""}
                      onChange={(e) => updateSetting("hero_location_label", e.target.value)}
                      disabled={!canEditWebsite}
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Hours Label</Label>
                    <Input
                      placeholder={autoHero.hero_hours_label}
                      value={settings.hero_hours_label ?? ""}
                      onChange={(e) => updateSetting("hero_hours_label", e.target.value)}
                      disabled={!canEditWebsite}
                    />
                  </div>
                </div>
                <p className="-mt-2 text-[10px] text-muted-foreground">Shown beside your clinic address and today's hours, under the hero text.</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">Book Button Label</Label>
                    <Input
                      placeholder={autoHero.hero_primary_button_label}
                      value={settings.hero_primary_button_label ?? ""}
                      onChange={(e) => updateSetting("hero_primary_button_label", e.target.value)}
                      disabled={!canEditWebsite}
                    />
                    <p className="text-[10px] text-muted-foreground mt-0.5">The button that opens booking, in the top bar, the bottom bar on phones and the footer.</p>
                  </div>
                  <div>
                    <Label className="text-xs">Call Button Label</Label>
                    <Input
                      placeholder={autoHero.hero_secondary_button_label}
                      value={settings.hero_secondary_button_label ?? ""}
                      onChange={(e) => updateSetting("hero_secondary_button_label", e.target.value)}
                      disabled={!canEditWebsite}
                    />
                    {!isStaff ? (
                      <div className="mt-2">
                        <Label className="text-xs">Phone number on the Call button</Label>
                        <PhoneInput
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="10-digit mobile"
                          disabled={!canEditWebsite}
                          aria-label="Clinic phone number"
                        />
                        {phone.trim() && !isValidIndianPhone(phone) && (
                          <p className="text-[10px] text-destructive mt-0.5">{phoneErrorMessage}</p>
                        )}
                        <p className="text-[10px] text-muted-foreground mt-0.5">Shown after the label in the hero, clinic details and footer. This is the same clinic phone as in Profile. Clear it to hide the Call button.</p>
                      </div>
                    ) : (
                      <p className="text-[10px] text-muted-foreground mt-0.5">Your phone number is added after it in the hero. Only the clinic owner can change the number.</p>
                    )}
                  </div>
                </div>

                <div>
                  <Label className="text-xs">"Get Directions" Link Label</Label>
                  <Input
                    placeholder={autoHero.hero_directions_label}
                    value={settings.hero_directions_label ?? ""}
                    onChange={(e) => updateSetting("hero_directions_label", e.target.value)}
                    disabled={!canEditWebsite}
                  />
                </div>

                <div className="p-3 rounded-lg bg-secondary space-y-2 border border-border/50">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Photo badge (floats on your hero photo)</Label>
                    <Switch
                      checked={settings.show_hero_stat_badge ?? true}
                      onCheckedChange={(v) => updateSetting("show_hero_stat_badge", v)}
                      disabled={!canEditWebsite}
                    />
                  </div>
                  {(settings.show_hero_stat_badge ?? true) && (
                    <>
                      <Input
                        placeholder={autoHero.hero_stat_text || "Shows your rating, or your years of experience"}
                        value={settings.hero_stat_text ?? ""}
                        onChange={(e) => updateSetting("hero_stat_text", e.target.value)}
                        disabled={!canEditWebsite}
                      />
                      <Select
                        value={settings.hero_stat_icon || "Star"}
                        onValueChange={(v) => updateSetting("hero_stat_icon", v)}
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
                    </>
                  )}
                </div>
              </AccordionContent>
            </AccordionItem>
);

export default memo(HeroSection);
