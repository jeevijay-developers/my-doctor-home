import { memo } from "react";
import { UserCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import type { UpdateSetting, WebSettings } from "./types";

type Props = {
  settings: WebSettings;
  fullName?: string | null;
  canEdit: boolean;
  updateSetting: UpdateSetting;
  onAboutPhoto: (e: React.ChangeEvent<HTMLInputElement>) => void | Promise<void>;
  onEditAbout: () => void;
};

// `settings` here is the slice from useSettingsSlice(ABOUT_KEYS).
const AboutSection = ({ settings, fullName, canEdit: canEditWebsite, updateSetting, onAboutPhoto: handleAboutPhotoUpload, onEditAbout }: Props) => (
            <AccordionItem value="about" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  About
                  <Switch checked={settings.show_about ?? true} onCheckedChange={(v) => updateSetting("show_about", v)} onClick={(e) => e.stopPropagation()} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="space-y-3 pb-4">
                <p className="text-xs text-muted-foreground">
                  Your bio is the About text patients read on your website. Edit it, with your name, specialization, qualifications, experience, phone, clinic and consultation fee, in Edit About / Profile. Changes reflect on your public website and Profile page once saved.
                </p>
                <div>
                  <Label className="text-xs">About Photo</Label>
                  <div className="flex items-center gap-3 mt-1">
                    <div className="w-14 h-14 rounded-lg bg-secondary border border-border/50 flex items-center justify-center overflow-hidden shrink-0">
                      {settings.about_photo_url ? (
                        <img src={settings.about_photo_url} alt={`About photo of ${fullName || "the doctor"}`} className="w-full h-full object-cover" />
                      ) : (
                        <UserCircle className="h-6 w-6 text-muted-foreground" />
                      )}
                    </div>
                    {canEditWebsite && (
                      <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-royal hover:underline cursor-pointer">
                          <input type="file" accept="image/*" className="hidden" onChange={handleAboutPhotoUpload} />
                          {settings.about_photo_url ? "Change Photo" : "Upload Photo"}
                        </label>
                        {settings.about_photo_url && (
                          <button
                            type="button"
                            className="text-xs text-muted-foreground hover:underline text-left"
                            onClick={() => updateSetting("about_photo_url", null)}
                          >
                            Remove Photo
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Only used in the About section. Your Profile photo is not used here.
                  </p>
                </div>
                <Button size="sm" onClick={onEditAbout}>Edit About / Profile</Button>
              </AccordionContent>
            </AccordionItem>
);

export default memo(AboutSection);
