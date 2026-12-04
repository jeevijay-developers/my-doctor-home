import { memo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormattedPhoneInput } from "@/components/ui/formatted-phone-input";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import SeoSnippetEditor from "@/components/admin/SeoSnippetEditor";
import type { UpdateSetting, WebSettings } from "./types";

type Props = {
  settings: WebSettings;
  autoTitle: string;
  autoDescription: string;
  displayUrl: string;
  canEdit: boolean;
  updateSetting: UpdateSetting;
  onResetSeo: (key: "seo_title" | "seo_description") => void | Promise<void>;
  resettingSeo: "seo_title" | "seo_description" | null;
};

// `settings` here is the slice from useSettingsSlice(WEBSITE_SETTINGS_KEYS).
const WebsiteSettingsSection = ({ settings, autoTitle, autoDescription, displayUrl, canEdit: canEditWebsite, updateSetting, onResetSeo, resettingSeo }: Props) => (
            <AccordionItem value="websettings" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">Website Settings</AccordionTrigger>
              <AccordionContent className="space-y-3 pb-4">
                <SeoSnippetEditor
                  title={settings.seo_title || ""}
                  description={settings.seo_description || ""}
                  autoTitle={autoTitle}
                  autoDescription={autoDescription}
                  displayUrl={displayUrl}
                  disabled={!canEditWebsite}
                  onChange={updateSetting}
                  onReset={onResetSeo}
                  resetting={resettingSeo}
                />
                <div><Label>WhatsApp Number</Label><FormattedPhoneInput value={settings.whatsapp_number || ""} onChange={(e) => updateSetting("whatsapp_number", e.target.value)} placeholder="+919XXXXXXXX" /></div>
                <div><Label>WhatsApp Pre-fill Message</Label><Input value={settings.whatsapp_message || ""} onChange={(e) => updateSetting("whatsapp_message", e.target.value)} /></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><Label>Facebook</Label><Input value={settings.social_facebook || ""} onChange={(e) => updateSetting("social_facebook", e.target.value)} placeholder="URL" /></div>
                  <div><Label>Instagram</Label><Input value={settings.social_instagram || ""} onChange={(e) => updateSetting("social_instagram", e.target.value)} placeholder="URL" /></div>
                  <div><Label>YouTube</Label><Input value={settings.social_youtube || ""} onChange={(e) => updateSetting("social_youtube", e.target.value)} placeholder="URL" /></div>
                  <div><Label>LinkedIn</Label><Input value={settings.social_linkedin || ""} onChange={(e) => updateSetting("social_linkedin", e.target.value)} placeholder="URL" /></div>
                </div>
                <div><Label>Google Analytics ID</Label><Input value={settings.google_analytics_id || ""} onChange={(e) => updateSetting("google_analytics_id", e.target.value)} placeholder="G-XXXXXXXXXX" /></div>
              </AccordionContent>
            </AccordionItem>
);

export default memo(WebsiteSettingsSection);
