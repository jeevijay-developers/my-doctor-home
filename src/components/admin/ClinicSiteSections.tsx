import type { ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { Building2, Info, Loader2, UserCircle } from "lucide-react";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { buildClinicAbout, CLINIC_ABOUT_MAX } from "@/lib/clinicAbout";
import { LOGO_ACCEPT, logoExtension, validateLogoFile } from "@/lib/clinicLogo";
import {
  DEFAULT_DOCTORS_SUBTITLE, DEFAULT_DOCTORS_TITLE, DOCTORS_SUBTITLE_MAX, DOCTORS_TITLE_MAX,
} from "@/lib/clinicSiteText";
import { completenessChipLabel, practitionerCompleteness } from "@/lib/profileCompleteness";

// My Website controls for a TEAM clinic (2+ active doctors): one website for the whole clinic.
// Only the things the team site reads are offered here; the single-doctor hero controls stay in
// MyWebsite.tsx and their stored values are never touched. Doctors themselves are edited on the Doctors page.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Settings = Record<string, any>;
export interface ClinicDoctorRow {
  id: string;
  display_name: string;
  specialization?: string | null;
  photo_url?: string | null;
  bio?: string | null;
  qualifications?: string | null;
  experience_years?: number | null;
  consultation_fee?: number | null;
  registration_number?: string | null;
  directory_listed?: boolean | null;
}

const drName = (name: string) => `Dr. ${name.replace(/^dr\.?\s+/i, "")}`;
const initials = (name: string) =>
  name.replace(/^dr\.?\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

const triggerClass = "text-sm font-semibold text-primary";
const itemClass = "border rounded-xl px-4";

export const TeamBanner = () => (
  <div role="note" className="mb-3 flex gap-3 rounded-xl border border-royal/20 bg-royal/5 p-3">
    <Info className="mt-0.5 h-4 w-4 shrink-0 text-royal" aria-hidden="true" />
    <div className="text-xs text-muted-foreground">
      <p className="font-semibold text-primary">You run one website for the whole clinic</p>
      <p className="mt-0.5">
        Doctors, their bios and fees are managed on the{" "}
        <Link to="/admin/doctors" className="font-medium text-royal underline underline-offset-2">Doctors page</Link>.
      </p>
    </div>
  </div>
);

/** A show/hide switch that sits in an accordion header without toggling the accordion. */
const HeaderSwitch = ({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <Switch aria-label={label} checked={checked} onCheckedChange={onChange} onClick={(e) => e.stopPropagation()} disabled={disabled} />
);

export type UploadState = { status: "idle" | "uploading" | "done" | "error"; message?: string };

export const PhotoField = ({
  label, kind, url, alt, canEdit, onUpload, onRemove, note, accept = "image/*", upload, onRetry, fit = "contain",
}: {
  label: string; kind: string; url?: string | null; alt: string; canEdit: boolean;
  onUpload: (e: ChangeEvent<HTMLInputElement>) => void; onRemove: () => void; note?: string; accept?: string;
  upload?: UploadState; onRetry?: () => void; fit?: "contain" | "cover";
}) => {
  const uploading = upload?.status === "uploading";
  return (
  <div aria-busy={uploading}>
    <Label className="text-xs">{label}</Label>
    <div className="mt-1 flex items-center gap-3">
      <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/50 bg-secondary">
        {url ? <img src={url} alt={alt} className={`h-full w-full ${fit === "cover" ? "object-cover" : "object-contain"} ${uploading ? "opacity-40" : ""}`} /> : <UserCircle className="h-6 w-6 text-muted-foreground" aria-hidden="true" />}
        {uploading && (
          <span className="absolute inset-0 flex items-center justify-center bg-background/60">
            <Loader2 className="h-5 w-5 animate-spin text-royal" aria-hidden="true" />
          </span>
        )}
      </div>
      {canEdit && (
        <div className="flex flex-col gap-1">
          <label className={`text-xs font-medium text-royal focus-within:underline ${uploading ? "pointer-events-none opacity-60" : "cursor-pointer hover:underline"}`}>
            <input type="file" accept={accept} className="sr-only" onChange={onUpload} disabled={uploading} />
            {uploading ? "Uploading..." : url ? `Change ${kind}` : `Upload ${kind}`}
          </label>
          {url && (
            <button type="button" disabled={uploading} className="text-left text-xs text-muted-foreground hover:underline disabled:opacity-60" onClick={onRemove}>
              {`Remove ${kind}`}
            </button>
          )}
        </div>
      )}
    </div>
    {upload && (
      <p role={upload.status === "error" ? "alert" : "status"} className={`mt-1 text-[11px] ${upload.status === "error" ? "text-destructive" : "text-muted-foreground"}`}>
        {upload.status === "uploading" && "Uploading, please wait..."}
        {upload.status === "done" && "Uploaded. Click Save to publish it."}
        {upload.status === "error" && (
          <>
            {upload.message || "Upload failed."}{" "}
            {onRetry && <button type="button" className="font-medium underline underline-offset-2" onClick={onRetry}>Try again</button>}
          </>
        )}
      </p>
    )}
    {note && <p className="mt-1 text-[10px] text-muted-foreground">{note}</p>}
  </div>
  );
};

interface Props {
  settings: Settings;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateSetting: (key: string, value: any) => void;
  canEdit: boolean;
  profile: { id: string; clinic_name?: string | null; city?: string | null } | null;
  doctors: ClinicDoctorRow[];
  onHeroPhoto: (e: ChangeEvent<HTMLInputElement>) => void;
  heroUpload?: UploadState;
  onHeroRetry?: () => void;
  onAboutPhoto: (e: ChangeEvent<HTMLInputElement>) => void;
}

/** The four accordion items that replace Hero Banner, Quick Stats and About for a team clinic. */
export const ClinicSiteItems = ({ settings, updateSetting, canEdit, profile, doctors, onHeroPhoto, heroUpload, onHeroRetry, onAboutPhoto }: Props) => {
  const about: string = settings.clinic_about ?? "";

  const uploadLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !profile || !canEdit) return;
    const problem = validateLogoFile(f);
    if (problem) { toast({ title: "Logo not uploaded", description: problem, variant: "destructive" }); return; }
    const path = `${profile.id}/logo.${logoExtension(f)}`;
    const { error } = await supabase.storage.from("doctor-uploads").upload(path, f, { upsert: true });
    if (error) { toast({ title: "Upload failed", description: error.message, variant: "destructive" }); return; }
    const { data: { publicUrl } } = supabase.storage.from("doctor-uploads").getPublicUrl(path);
    // upsert reuses the path, so bust the cache or browsers keep the old logo.
    updateSetting("logo_url", `${publicUrl}?v=${Date.now()}`);
    toast({ title: "Logo uploaded — click Save to publish it" });
  };

  const fillAbout = () =>
    updateSetting("clinic_about", buildClinicAbout({
      clinicName: profile?.clinic_name,
      city: profile?.city,
      specialties: doctors.map((d) => d.specialization),
      doctorCount: doctors.length,
    }));

  return (
    <>
      <AccordionItem value="identity" className={itemClass}>
        <AccordionTrigger className={triggerClass}>Clinic identity</AccordionTrigger>
        <AccordionContent className="space-y-4 pb-4">
          <PhotoField
            label="Clinic logo" kind="logo" url={settings.logo_url} alt="Clinic logo" canEdit={canEdit} accept={LOGO_ACCEPT}
            onUpload={uploadLogo} onRemove={() => updateSetting("logo_url", null)}
            note="PNG, JPG or WebP, up to 1 MB. A square or wide logo on a plain background works best."
          />
          <div>
            <Label className="text-xs">Clinic name</Label>
            <div className="mt-1 flex items-center gap-2 rounded-lg border border-border/50 bg-secondary px-3 py-2">
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm text-primary">{profile?.clinic_name?.trim() || "Not set yet"}</span>
              <Link to="/admin/settings" className="shrink-0 text-xs font-medium text-royal underline underline-offset-2">Change in Settings</Link>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>

      <AccordionItem value="hero" className={itemClass}>
        <AccordionTrigger className={triggerClass}>Hero</AccordionTrigger>
        <AccordionContent className="space-y-4 pb-4">
          <p className="text-xs text-muted-foreground">
            The first thing patients see. The clinic name is shown as the title. Changes show in the preview as you type; Save to publish them.
          </p>
          <div>
            <Label htmlFor="team-tagline" className="text-xs">Tagline</Label>
            <Textarea
              id="team-tagline" rows={2} disabled={!canEdit}
              placeholder="A short line under the clinic name. Leave empty to use the automatic text."
              value={settings.hero_description ?? ""}
              onChange={(e) => updateSetting("hero_description", e.target.value)}
            />
            <p className="mt-0.5 text-[10px] text-muted-foreground">About 200 characters reads best ({(settings.hero_description ?? "").length}/200).</p>
          </div>
          <PhotoField
            label="Hero photo" kind="hero photo" url={settings.hero_photo_url} alt="Hero" canEdit={canEdit}
            onUpload={onHeroPhoto} upload={heroUpload} onRetry={onHeroRetry} onRemove={() => updateSetting("hero_photo_url", null)}
            note="If you add no photo we show your doctors together."
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <Label htmlFor="team-primary-btn" className="text-xs">Primary button label</Label>
              <Input id="team-primary-btn" placeholder="Book appointment" disabled={!canEdit}
                value={settings.hero_primary_button_label ?? ""} onChange={(e) => updateSetting("hero_primary_button_label", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="team-secondary-btn" className="text-xs">Secondary button label</Label>
              <Input id="team-secondary-btn" placeholder="Call <your number>" disabled={!canEdit}
                value={settings.hero_secondary_button_label ?? ""} onChange={(e) => updateSetting("hero_secondary_button_label", e.target.value)} />
              <p className="mt-0.5 text-[10px] text-muted-foreground">Only shown when a clinic phone number is set.</p>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>

      <AccordionItem value="about" className={itemClass}>
        <AccordionTrigger className={triggerClass}>
          <div className="flex w-full items-center justify-between pr-2">
            About the clinic
            <HeaderSwitch label="Show about the clinic section" checked={settings.show_about ?? true} onChange={(v) => updateSetting("show_about", v)} disabled={!canEdit} />
          </div>
        </AccordionTrigger>
        <AccordionContent className="space-y-4 pb-4">
          <div>
            <Label htmlFor="team-about" className="text-xs">About the clinic</Label>
            <Textarea
              id="team-about" aria-label="About the clinic text" rows={6} maxLength={CLINIC_ABOUT_MAX} disabled={!canEdit}
              placeholder="Tell patients about your clinic, the care you offer and how to reach you."
              value={about} onChange={(e) => updateSetting("clinic_about", e.target.value)}
            />
            <div className="mt-0.5 flex items-start justify-between gap-2">
              <p className="text-[10px] text-muted-foreground">Shown in the "About the clinic" section of your clinic website. This is about the clinic as a whole; each doctor's own bio is edited on the Doctors page. Plain text only. Leave it empty and the site shows an automatic factual summary.</p>
              <span className="shrink-0 text-[10px] text-muted-foreground"><span>{`${about.length}/${CLINIC_ABOUT_MAX}`}</span> characters</span>
            </div>
            <Button type="button" size="sm" variant="outline" className="mt-2" disabled={!canEdit || about.trim() !== ""} onClick={fillAbout}>
              Fill from my clinic details
            </Button>
            {about.trim() !== "" && canEdit && <p className="mt-1 text-[10px] text-muted-foreground">Clear the text to fill it again from your clinic details.</p>}
          </div>
          <PhotoField
            label="About photo" kind="about photo" url={settings.about_photo_url} alt="About" canEdit={canEdit}
            onUpload={onAboutPhoto} onRemove={() => updateSetting("about_photo_url", null)}
            note="Only used in the About section."
          />
        </AccordionContent>
      </AccordionItem>

      <AccordionItem value="doctors" className={itemClass}>
        <AccordionTrigger className={triggerClass}>
          <div className="flex w-full items-center justify-between pr-2">
            Doctors on the website
            <HeaderSwitch label="Show doctors section" checked={settings.show_doctors ?? true} onChange={(v) => updateSetting("show_doctors", v)} disabled={!canEdit} />
          </div>
        </AccordionTrigger>
        <AccordionContent className="space-y-4 pb-4">
          <div className="grid grid-cols-1 gap-2">
            <div>
              <Label htmlFor="doctors-title" className="text-xs">Section title</Label>
              <Input id="doctors-title" maxLength={DOCTORS_TITLE_MAX} disabled={!canEdit} placeholder={DEFAULT_DOCTORS_TITLE}
                value={settings.doctors_title ?? ""} onChange={(e) => updateSetting("doctors_title", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="doctors-subtitle" className="text-xs">Section intro</Label>
              <Textarea id="doctors-subtitle" rows={2} maxLength={DOCTORS_SUBTITLE_MAX} disabled={!canEdit} placeholder={DEFAULT_DOCTORS_SUBTITLE}
                value={settings.doctors_subtitle ?? ""} onChange={(e) => updateSetting("doctors_subtitle", e.target.value)} />
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium">Your doctors</p>
            <ul aria-label="Clinic doctors" className="space-y-2">
              {doctors.map((d) => {
                const c = practitionerCompleteness(d);
                const listed = d.directory_listed !== false;
                return (
                  <li key={d.id} className="flex items-center gap-3 rounded-lg border border-border/50 bg-secondary p-2">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-card text-xs font-semibold text-primary">
                      {d.photo_url ? <img src={d.photo_url} alt="" className="h-full w-full object-cover" /> : initials(d.display_name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-primary">{drName(d.display_name)}</p>
                      {d.specialization && <p className="truncate text-xs text-muted-foreground">{d.specialization}</p>}
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${listed ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>
                          {listed ? "Shown on website" : "Not shown on website"}
                        </span>
                        <span className="rounded-full bg-card px-2 py-0.5 text-[10px] text-muted-foreground">{completenessChipLabel(c)}</span>
                      </div>
                    </div>
                    <Link to="/admin/doctors" aria-label={`Edit ${drName(d.display_name)}`} className="shrink-0 text-xs font-medium text-royal underline underline-offset-2">Edit</Link>
                  </li>
                );
              })}
            </ul>
            <p className="mt-1 text-[10px] text-muted-foreground">Names, bios, photos, fees and hours are edited on the Doctors page.</p>
          </div>
        </AccordionContent>
      </AccordionItem>
    </>
  );
};
