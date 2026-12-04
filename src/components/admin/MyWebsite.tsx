import { lazy, Suspense, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { Globe, ExternalLink, Copy, Monitor, Smartphone, Tablet, Save, Loader2, MessageSquare, Mail, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { isValidIndianPhone, normalizeIndianPhone, phoneErrorMessage } from "@/lib/phone";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ProfilePage from "@/components/admin/ProfilePage";
import { toast } from "@/hooks/use-toast";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import { DEFAULT_QUICK_STATS } from "@/lib/quickStats";
import { buildDoctorMeta } from "@/lib/seo/doctorSeo";
import { SLOT_DURATION_OPTIONS } from "@/lib/timeSlots";
import { loadReviewSummary, type ReviewSummaryRow } from "@/lib/reviewSummary";
import { PREVIEW_SETTINGS_MESSAGE, withoutPlatformDefaults, automaticHeroText, prefillHeroText, stripAutomaticHeroText, type AutomaticHeroText } from "@/lib/doctorSite/heroSettings";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { clinicDisplayUrl } from "@/lib/clinicSlug";
import { ClinicSiteItems, TeamBanner, type UploadState } from "@/components/admin/ClinicSiteSections";
import { compressImage } from "@/lib/imageCompress";
import { removeReplacedUpload, uploadPathFromUrl } from "@/lib/storageCleanup";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import type { Service, WorkingHour, Review, WebSettings } from "@/components/admin/my-website/types";
import { HERO_KEYS, QUICK_STATS_KEYS, ABOUT_KEYS, BOOKING_KEYS, WEBSITE_SETTINGS_KEYS } from "@/components/admin/my-website/settingsKeys";
import { useSettingsSlice } from "@/components/admin/my-website/useSettingsSlice";
import HeroSection from "@/components/admin/my-website/HeroSection";
import QuickStatsSection from "@/components/admin/my-website/QuickStatsSection";
import AboutSection from "@/components/admin/my-website/AboutSection";
import ServicesSection from "@/components/admin/my-website/ServicesSection";
import GallerySection from "@/components/admin/my-website/GallerySection";
import HoursSection from "@/components/admin/my-website/HoursSection";
import OnlineConsultationSection from "@/components/admin/my-website/OnlineConsultationSection";
import BookingSection from "@/components/admin/my-website/BookingSection";
import WebsiteSettingsSection from "@/components/admin/my-website/WebsiteSettingsSection";
import PreviewPane from "@/components/admin/my-website/PreviewPane";

const HERO_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

const idsKey = (ids: string[]) => [...ids].sort().join(",");
const SERVICE_MAPPING_ERRORS: Record<string, string> = {
  FORBIDDEN: "You don't have permission to change which doctors offer a service.",
  NOT_FOUND: "That service could not be found. Refresh and try again.",
  INVALID_PRACTITIONER: "One of the chosen doctors is not active in this clinic.",
};


const WebsiteEditor = ({ heightClass, onDirtyChange }: { heightClass: string; onDirtyChange?: (dirty: boolean) => void }) => {
  const nav = useNavigate();
  const { profile, isStaff, can, refetch: refetchProfile } = useProfile();
  // The number shown on the Call button is the clinic phone from Profile (profiles.phone). It is edited
  // here too and saved to the same place, so the two screens can never disagree. Owner only: staff cannot write the profile.
  const [phone, setPhone] = useState("");
  const savedPhone = (profile as any)?.phone || "";
  useEffect(() => { setPhone(savedPhone); }, [savedPhone]);
  const { hasFeature, sourceOf, loading: featuresLoading } = useFeatureAccess();
  const isPremium = hasFeature(FEATURE_KEYS.ONLINE_CONSULTATION);
  // Working hours belong to a doctor (practitioner). This page edits the main doctor's;
  // in a multi-doctor clinic each doctor's hours live on the Doctors page instead.
  // Until the main doctor is known, hours load by clinic as they always did (in a
  // single-doctor clinic those are the same rows), so the grid never shows up empty.
  const { primary, isMulti, active: activeDoctors } = usePractitioners();
  const activeList = useMemo(() => activeDoctors ?? [], [activeDoctors]);
  const isMultiRef = useRef(isMulti);
  isMultiRef.current = isMulti;
  // Saved "Offered by" per service id (as loaded / last saved), so only real changes are written.
  const savedOfferedRef = useRef<Record<string, string>>({});
  const mappingsLoadedRef = useRef(false);
  const primaryId = primary?.id ?? null;
  const primaryIdRef = useRef(primaryId);
  primaryIdRef.current = primaryId;
  const hoursLoadedFor = useRef<string | null>(null);
  // This page is route-gated only on "View My Website" (website.view), so a
  // staff member with just that checkbox reaches it — but everything below
  // (services, hours, gallery, settings) writes through website.edit /
  // website.settings, and review pin/hide writes through reviews.manage
  // (see the staff_permission_policies migration). Without these, the editor
  // showed every control as if it were usable regardless of what the doctor
  // actually granted, and only silently failed at the RLS layer on save.
  const canEditWebsite = !isStaff || can("website.edit") || can("website.settings");
  const canViewReviews = !isStaff || can("reviews.view");
  const canViewBlog = !isStaff || can("blog.view");
  const [settings, setSettings] = useState<WebSettings>({});
  const [aboutOpen, setAboutOpen] = useState(false);
  const [services, setServices] = useState<Service[]>([]);
  const [workingHours, setWorkingHours] = useState<WorkingHour[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [mobileView, setMobileView] = useState<"edit" | "preview">("edit");
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  // Unsaved-changes tracking: `baseline` is the editable state as last loaded/saved (null until the first load,
  // so a fresh page is never "dirty"). load() runs after every successful save, which re-captures it.
  type EditorSnapshot = { settings: WebSettings; services: Service[]; workingHours: WorkingHour[]; phone: string };
  const [baseline, setBaseline] = useState<EditorSnapshot | null>(null);
  const [loadTick, setLoadTick] = useState(0);
  const [previewKey, setPreviewKey] = useState(0);
  const previewRef = useRef<HTMLIFrameElement>(null);
  // The hero boxes show the site's automatic text; `prefilledRef` is what was filled in at load, `autoHeroRef` what the site shows now.
  const prefilledRef = useRef<AutomaticHeroText | null>(null);
  const autoHeroRef = useRef<AutomaticHeroText | null>(null);
  const withoutAutomaticHero = <T extends Record<string, unknown>>(s: T): T => {
    let out = s;
    if (prefilledRef.current) out = stripAutomaticHeroText(out, prefilledRef.current);
    if (autoHeroRef.current) out = stripAutomaticHeroText(out, autoHeroRef.current);
    return out;
  };
  const sendPreview = useCallback(() => {
    const frame = previewRef.current?.contentWindow;
    if (!frame || !profile?.slug) return;
    frame.postMessage({ type: PREVIEW_SETTINGS_MESSAGE, slug: profile.slug, settings: withoutAutomaticHero(settings) }, window.location.origin);
  }, [settings, profile?.slug]);
  // Debounced so typing stays smooth; the preview updates a moment after each keystroke.
  useEffect(() => {
    const t = window.setTimeout(sendPreview, 150);
    return () => window.clearTimeout(t);
  }, [sendPreview]);

  const fetchHours = useCallback((clinicId: string) => {
    const pid = primaryIdRef.current;
    hoursLoadedFor.current = pid;
    let q = supabase.from("working_hours").select("*").eq("doctor_id", clinicId);
    if (pid) q = q.eq("practitioner_id", pid);
    return q.order("day_of_week");
  }, []);

  const offeredMap = (rows: { service_id: string; practitioner_id: string }[]) => {
    const m: Record<string, string[]> = {};
    for (const row of rows) (m[row.service_id] ??= []).push(row.practitioner_id);
    return m;
  };
  const recordSaved = (m: Record<string, string[]>) => {
    // A service absent from the map is "all doctors" (empty key).
    savedOfferedRef.current = Object.fromEntries(Object.entries(m).map(([id, ids]) => [id, idsKey(ids)]));
  };

  const storedPhotoUrlsRef = useRef<{ hero_photo_url: string | null; about_photo_url: string | null }>({ hero_photo_url: null, about_photo_url: null });

  const load = useCallback(async () => {
    if (!profile) return;
    const multiNow = isMultiRef.current;
    const [settingsRes, servicesRes, hoursRes, reviewsRes, mappingRes] = await Promise.all([
      supabase.from("website_settings").select("*").eq("doctor_id", profile.id).single(),
      supabase.from("services").select("*").eq("doctor_id", profile.id).order("sort_order"),
      fetchHours(profile.id),
      loadReviewSummary(profile.id).then((data) => ({ data })).catch(() => ({ data: [] as ReviewSummaryRow[] })),
      multiNow ? supabase.from("service_practitioners").select("service_id, practitioner_id").eq("doctor_id", profile.id) : Promise.resolve(null),
    ]);
    if (settingsRes.data) {
      // The photo URLs the database holds right now: the only ones a later save may clean up after.
      storedPhotoUrlsRef.current = {
        hero_photo_url: (settingsRes.data as any).hero_photo_url ?? null,
        about_photo_url: (settingsRes.data as any).about_photo_url ?? null,
      };
      let parsedStats = null;
      if (settingsRes.data.seo_keywords) {
        try {
          const parsed = JSON.parse(settingsRes.data.seo_keywords);
          if (Array.isArray(parsed) && parsed.length > 0) parsedStats = parsed;
        } catch (e) {
          // not JSON keywords
        }
      }
      // Blank SEO fields stay blank ("Automatic"): pre-filling them used to save the generated text back
      // as if the doctor had written it, which then overrode better automatic text. The automatic text is
      // shown as a placeholder and in the preview instead (see autoSeo below).
      // The hero boxes show the text the site uses now; it is turned back into "automatic" on save and in the preview.
      const auto = automaticHeroText(profile, ((reviewsRes.data || []) as Review[]).filter((r) => r.is_visible));
      prefilledRef.current = auto;
      setSettings(prefillHeroText(withoutPlatformDefaults({
        ...settingsRes.data,
        seo_title: settingsRes.data.seo_title?.trim() ? settingsRes.data.seo_title : "",
        seo_description: settingsRes.data.seo_description?.trim() ? settingsRes.data.seo_description : "",
        quick_stats: parsedStats || DEFAULT_QUICK_STATS,
      }), auto));
    }
    const mapping = mappingRes && !mappingRes.error ? offeredMap((mappingRes.data || []) as any[]) : null;
    if (mapping) { mappingsLoadedRef.current = true; recordSaved(mapping); }
    setServices((servicesRes.data || []).map((s: any) => ({
      ...s, description: s.description || "",
      ...(mapping ? { offeredBy: mapping[s.id] ?? [] } : {}),
    })));
    setWorkingHours((hoursRes.data || []) as WorkingHour[]);
    setReviews((reviewsRes.data || []) as Review[]);
    setLoadTick((t) => t + 1);
  }, [profile, fetchHours]);

  useEffect(() => { load(); }, [load]);

  // The main doctor arrived after the first load: reload just the hours (not the whole
  // page, which would throw away unsaved edits elsewhere).
  useEffect(() => {
    if (!profile || !primaryId || hoursLoadedFor.current === primaryId) return;
    // Fewer than two doctors: the unfiltered clinic load already returned this doctor's rows, and a
    // late refetch could overwrite edits made since. Only a multi-doctor clinic needs the filter.
    if (!isMulti) { hoursLoadedFor.current = primaryId; return; }
    let cancelled = false;
    fetchHours(profile.id).then((res) => {
      if (!cancelled && !res.error) {
        const rows = (res.data || []) as WorkingHour[];
        setWorkingHours(rows);
        setBaseline((b) => (b ? { ...b, workingHours: rows } : b)); // a late load is not a user edit
      }
    });
    return () => { cancelled = true; };
  }, [profile, primaryId, isMulti, fetchHours]);

  // The doctor list arrived after the page loaded: fetch the service mappings once and fill them in.
  useEffect(() => {
    if (!profile || !isMulti || mappingsLoadedRef.current) return;
    let cancelled = false;
    (async () => {
      const res = await supabase.from("service_practitioners").select("service_id, practitioner_id").eq("doctor_id", profile.id);
      if (cancelled || res.error) return;
      const m = offeredMap((res.data || []) as any[]);
      mappingsLoadedRef.current = true;
      recordSaved(m);
      const fill = (prev: Service[]) => prev.map((s) => (s.offeredBy === undefined ? { ...s, offeredBy: s.id ? m[s.id] ?? [] : [] } : s));
      setServices(fill);
      setBaseline((b) => (b ? { ...b, services: fill(b.services) } : b)); // a late load is not a user edit
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, isMulti]);

  const lastFailureRef = useRef("");

  useEffect(() => {
    if (loadTick > 0) setBaseline({ settings, services, workingHours, phone });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadTick]);
  const dirty = canEditWebsite && baseline !== null &&
    JSON.stringify({ settings, services, workingHours, phone }) !== JSON.stringify(baseline);
  const { guard, pendingLeave, confirmLeave, cancelLeave } = useUnsavedChangesGuard(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const saveAllRef = useCallback(() => {
    if (profile && settings.id) saveAll(true);
  }, [profile, settings, services, workingHours, isMulti]);

  useEffect(() => {
    const interval = setInterval(saveAllRef, 30000);
    return () => clearInterval(interval);
  }, [saveAllRef]);

  // Writes "Offered by" through the RPC, only when it differs from what was loaded or last saved.
  // Returns the reason it failed, or null when saved (or nothing to save).
  const saveOfferedBy = async (s: Service, serviceId: string | undefined): Promise<string | null> => {
    if (!serviceId || !s.offeredBy) return null;
    const key = idsKey(s.offeredBy);
    if ((savedOfferedRef.current[serviceId] ?? "") === key) return null;
    const active = activeList.map((d) => d.id);
    const chosen = s.offeredBy.filter((id) => active.includes(id));
    // Every active doctor selected is the same as "all doctors", which also covers doctors added later.
    const payload = chosen.length === active.length ? [] : chosen;
    const { data, error } = await supabase.rpc("set_service_practitioners" as any, { _service_id: serviceId, _practitioner_ids: payload } as any);
    const res = data as { ok?: boolean; error?: string } | null;
    if (error || !res?.ok) {
      const code = res?.error ?? error?.message;
      return (code && (SERVICE_MAPPING_ERRORS[code] ?? practitionerErrorMessage(code))) || "Please try again.";
    }
    savedOfferedRef.current[serviceId] = key;
    return null;
  };

  const saveAll = async (silent = false) => {
    if (!profile || !canEditWebsite) return;
    setSaving(true);
    try {
    for (const s of services) {
      if (s.price < 0) { toast({ title: "Invalid service price", description: `Price for "${s.name || 'service'}" cannot be negative.`, variant: "destructive" }); return; }
      if (s.duration < 1) { toast({ title: "Invalid service duration", description: `Duration for "${s.name || 'service'}" must be at least 1 minute.`, variant: "destructive" }); return; }
    }
    if (settings.online_fee != null && settings.online_fee < 0) {
      toast({ title: "Invalid fee", description: "Online consultation fee cannot be negative.", variant: "destructive" });
      return;
    }
    if (settings.booking_advance_days != null && (settings.booking_advance_days < 1 || settings.booking_advance_days > 365)) {
      toast({ title: "Invalid booking days", description: "Advance booking days must be between 1 and 365.", variant: "destructive" });
      return;
    }
    if (settings.slot_duration_minutes != null && !(SLOT_DURATION_OPTIONS as readonly number[]).includes(settings.slot_duration_minutes)) {
      toast({ title: "Invalid slot duration", description: "Choose a valid appointment slot duration.", variant: "destructive" });
      return;
    }

    const phoneEdited = !isStaff && phone.trim() !== String(savedPhone).trim();
    const phoneInvalid = phoneEdited && !!phone.trim() && !isValidIndianPhone(phone);
    // Autosave must not nag while a number is half typed: it just leaves the phone alone until it is valid.
    if (phoneInvalid && !silent) {
      toast({ title: "Invalid phone number", description: phoneErrorMessage, variant: "destructive" });
      return;
    }
    const phoneChanged = phoneEdited && !phoneInvalid;

    const { id: _id, doctor_id: _did, created_at: _ca, updated_at: _ua, quick_stats, ...settingsData } = withoutAutomaticHero(settings);
    if (isMulti) {
      // Blank team-site text is stored as NULL (never an empty string), so the site falls back to its automatic text.
      for (const k of ["clinic_about", "doctors_title", "doctors_subtitle"]) {
        if (k in settingsData) (settingsData as any)[k] = String((settingsData as any)[k] ?? "").trim() || null;
      }
    }
    if (quick_stats) {
      (settingsData as any).seo_keywords = JSON.stringify(quick_stats);
    }
    const { error: settingsError } = await supabase.from("website_settings").update(settingsData as any).eq("doctor_id", profile.id);
    if (settingsError) { toast({ title: "Save failed", description: settingsError.message, variant: "destructive" }); return; }

    // The new photo URLs are stored now: remove an earlier file whose path changed (e.g. .jpg -> .webp).
    for (const [key, folder] of [["hero_photo_url", "hero-photo."], ["about_photo_url", "about-photo."]] as const) {
      const prev = storedPhotoUrlsRef.current[key];
      const next = (settingsData as any)[key] as string | null | undefined;
      if (next === undefined || next === prev) continue;
      storedPhotoUrlsRef.current[key] = next ?? null;
      await removeReplacedUpload(supabase, prev, uploadPathFromUrl(next), `${profile.id}/${folder}`);
    }

    if (phoneChanged) {
      const next = phone.trim() ? normalizeIndianPhone(phone) : "";
      const { error: phoneError } = await supabase.from("profiles").update({ phone: next } as any).eq("id", profile.id);
      if (phoneError) { toast({ title: "Could not save the phone number", description: phoneError.message, variant: "destructive" }); return; }
      await refetchProfile();
    }

    // Every write below is checked. Anything that fails is reported once, the unsaved rows stay as the
    // owner left them, and the reload is skipped so a restriction or new service is never silently reverted.
    const failures: { what: string; detail: string }[] = [];
    const insertedIds = new Map<number, string>();
    for (const [idx, s] of services.entries()) {
      const label = s.name?.trim() || "a service";
      let newServiceId: string | undefined;
      if (s.id) {
        const { error } = await supabase.from("services").update({ name: s.name, description: s.description, price: s.price, type: s.type, duration: s.duration, active: s.active, sort_order: s.sort_order }).eq("id", s.id);
        if (error) { failures.push({ what: `"${label}"`, detail: error.message || "Please try again." }); continue; }
      } else {
        const row = { doctor_id: profile.id, name: s.name, description: s.description, price: s.price, type: s.type, duration: s.duration, active: s.active, sort_order: s.sort_order };
        if (isMulti) {
          // A multi-doctor clinic needs the new id to save which doctors offer the service.
          const ins: any = await supabase.from("services").insert(row).select("id").single();
          if (ins?.error || !ins?.data?.id) { failures.push({ what: `"${label}"`, detail: ins?.error?.message || "Please try again." }); continue; }
          newServiceId = ins.data.id;
          insertedIds.set(idx, ins.data.id);
        } else {
          const { error } = await supabase.from("services").insert(row);
          if (error) { failures.push({ what: `"${label}"`, detail: error.message || "Please try again." }); continue; }
        }
      }
      if (isMulti && s.offeredBy) {
        const mappingError = await saveOfferedBy(s, s.id ?? newServiceId);
        if (mappingError) failures.push({ what: `which doctors offer "${label}"`, detail: mappingError });
      }
    }
    if (insertedIds.size) {
      // Remember the ids of services that were created, so the next save updates them instead of adding copies.
      setServices((prev) => prev.map((row, i) => (!row.id && insertedIds.has(i) ? { ...row, id: insertedIds.get(i) } : row)));
    }
    if (failures.length) {
      const detail = Array.from(new Set(failures.map((f) => f.detail))).join(" ");
      const text = `${failures.map((f) => f.what).join(", ")}|${detail}`;
      if (!silent || text !== lastFailureRef.current) {
        toast({ title: `Could not save ${failures.map((f) => f.what).join(", ")}`, description: detail, variant: "destructive" });
      }
      lastFailureRef.current = text;
      return;
    }
    lastFailureRef.current = "";

    // In a multi-doctor clinic the grid is hidden and hours are edited on the Doctors
    // page; writing these (possibly stale) rows back on autosave would undo those edits.
    for (const wh of isMulti ? [] : workingHours) {
      if (wh.id) {
        await supabase.from("working_hours").update({
          is_open: wh.is_open, start_time: wh.start_time, end_time: wh.end_time,
          start_time_2: wh.start_time_2, end_time_2: wh.end_time_2,
        }).eq("id", wh.id);
      }
    }

    setLastSaved(new Date());
    if (!silent) {
      setPreviewKey((k) => k + 1);
      toast({ title: "Changes saved!" });
    }
    load();
    } finally {
      // Every early return (validation failures, save errors) must release the Save button.
      setSaving(false);
    }
  };

  const updateSetting = useCallback((key: string, value: any) => setSettings((prev) => ({ ...prev, [key]: value })), []);
  const autoHero = useMemo(() => automaticHeroText(profile, reviews.filter((r) => r.is_visible)), [profile, reviews]);
  autoHeroRef.current = autoHero;
  const heroDiffersFromAutomatic = (Object.keys(autoHero) as (keyof AutomaticHeroText)[]).some(
    (k) => k in settings && String(settings[k] ?? "").trim().toLowerCase() !== autoHero[k].trim().toLowerCase(),
  );
  const resetHeroToAutomatic = useCallback(() => setSettings((prev) => prefillHeroText({
    ...prev, hero_headline_line1: "", hero_headline_line2: "", hero_description: "", hero_location_label: "", hero_hours_label: "",
    hero_primary_button_label: "", hero_secondary_button_label: "", hero_directions_label: "", hero_stat_text: "",
  }, autoHero)), [autoHero]);

  // What the public page uses while the stored title/description is blank: the shared builder, so the
  // preview can never disagree with the page (team clinics get the clinic-level text).
  const autoSeo = useMemo(() => (profile
    ? buildDoctorMeta({
        origin: window.location.origin,
        profile,
        settings: { ...settings, seo_title: "", seo_description: "" },
        practitioners: activeList as any[],
      })
    : { title: "", description: "" }), [profile, settings, activeList]);

  const [resettingSeo, setResettingSeo] = useState<"seo_title" | "seo_description" | null>(null);
  // Clears one stored SEO value ("" is what an emptied box already saved) straight away, so the owner does
  // not have to find the Save button. On failure nothing changes locally and the error is shown.
  const resetSeoField = useCallback(async (key: "seo_title" | "seo_description") => {
    if (!profile || !canEditWebsite) return;
    setResettingSeo(key);
    try {
      const { error } = await supabase.from("website_settings").update({ [key]: "" } as any).eq("doctor_id", profile.id);
      if (error) {
        toast({ title: "Could not reset", description: error.message || "Please try again.", variant: "destructive" });
        return;
      }
      updateSetting(key, "");
      setPreviewKey((k) => k + 1);
      toast({ title: key === "seo_title" ? "Title is automatic again" : "Description is automatic again" });
    } finally {
      setResettingSeo(null);
    }
  }, [profile, canEditWebsite, updateSetting]);

  const [heroUpload, setHeroUpload] = useState<UploadState>({ status: "idle" });
  const heroUploadingRef = useRef(false);
  const heroFileRef = useRef<File | null>(null);
  const uploadHeroFile = useCallback(async (file: File) => {
    if (!profile || !canEditWebsite || heroUploadingRef.current) return;
    if (!file.type.startsWith("image/")) { setHeroUpload({ status: "error", message: "Please choose an image file (JPG, PNG or WebP)." }); return; }
    if (file.size > HERO_PHOTO_MAX_BYTES) { setHeroUpload({ status: "error", message: "That photo is over 5 MB. Please choose a smaller one." }); return; }
    heroFileRef.current = file;
    heroUploadingRef.current = true;
    setHeroUpload({ status: "uploading" });
    try {
      const small = await compressImage(file, { maxEdge: 1600, quality: 0.82 });
      const ext = small.name.split(".").pop();
      const path = `${profile.id}/hero-photo.${ext}`;
      const { error } = await supabase.storage.from("doctor-uploads").upload(path, small, { upsert: true });
      if (error) { setHeroUpload({ status: "error", message: error.message || "Upload failed." }); toast({ title: "Upload failed", description: error.message, variant: "destructive" }); return; }
      const { data: { publicUrl } } = supabase.storage.from("doctor-uploads").getPublicUrl(path);
      // upsert reuses the same path, so bust the cache or the browser keeps showing the old image.
      updateSetting("hero_photo_url", `${publicUrl}?v=${Date.now()}`);
      heroFileRef.current = null;
      setHeroUpload({ status: "done" });
      toast({ title: "Hero photo uploaded — click Save to publish it" });
    } catch (err) {
      setHeroUpload({ status: "error", message: err instanceof Error && err.message ? err.message : "Upload failed." });
    } finally {
      heroUploadingRef.current = false;
    }
  }, [profile, canEditWebsite, updateSetting]);
  const handleHeroPhotoUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void uploadHeroFile(file);
  }, [uploadHeroFile]);
  const retryHeroUpload = useCallback(() => { if (heroFileRef.current) void uploadHeroFile(heroFileRef.current); }, [uploadHeroFile]);
  useEffect(() => {
    if (heroUpload.status !== "uploading") return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [heroUpload.status]);

  const handleAboutPhotoUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked || !profile || !canEditWebsite) return;
    const file = await compressImage(picked, { maxEdge: 1200, quality: 0.82 });
    const ext = file.name.split(".").pop();
    const path = `${profile.id}/about-photo.${ext}`;
    const { error } = await supabase.storage.from("doctor-uploads").upload(path, file, { upsert: true });
    if (error) { toast({ title: "Upload failed", description: error.message, variant: "destructive" }); return; }
    const { data: { publicUrl } } = supabase.storage.from("doctor-uploads").getPublicUrl(path);
    updateSetting("about_photo_url", `${publicUrl}?v=${Date.now()}`);
    toast({ title: "About photo uploaded — click Save to publish it" });
  }, [profile, canEditWebsite, updateSetting]);

  // Services: callbacks are stable (they read the latest list through functional updates or a ref) so the
  // memoised Services section only re-renders when the list itself changes.
  const servicesRef = useRef(services);
  servicesRef.current = services;
  const addService = useCallback(() => {
    if (!canEditWebsite) return;
    setServices((prev) => [...prev, { name: "", description: "", price: 500, type: "clinic", duration: 30, active: true, sort_order: prev.length, ...(isMulti ? { offeredBy: [] } : {}) }]);
  }, [canEditWebsite, isMulti]);
  const removeService = useCallback(async (idx: number) => {
    if (!canEditWebsite) return;
    const current = servicesRef.current;
    const s = current[idx];
    if (s.id) await supabase.from("services").delete().eq("id", s.id);
    setServices(current.filter((_, i) => i !== idx));
  }, [canEditWebsite]);
  const updateService = useCallback((idx: number, key: string, value: any) => {
    setServices((prev) => {
      const updated = [...prev];
      (updated[idx] as any)[key] = value;
      return updated;
    });
  }, []);

  const updateWorkingHour = useCallback((dayIdx: number, key: string, value: any) => {
    setWorkingHours((prev) => {
      const updated = [...prev];
      const idx = updated.findIndex((h) => h.day_of_week === dayIdx);
      if (idx >= 0) (updated[idx] as any)[key] = value;
      return updated;
    });
  }, []);
  const resetHours = useCallback(() => {
    if (profile) fetchHours(profile.id).then((res) => { if (!res.error) setWorkingHours((res.data || []) as WorkingHour[]); });
  }, [profile, fetchHours]);
  const openAbout = useCallback(() => setAboutOpen(true), []);

  // Each memoised section gets only the settings it reads, with a stable identity until one of them changes.
  const heroSlice = useSettingsSlice(settings, HERO_KEYS);
  const quickStatsSlice = useSettingsSlice(settings, QUICK_STATS_KEYS);
  const aboutSlice = useSettingsSlice(settings, ABOUT_KEYS);
  const bookingSlice = useSettingsSlice(settings, BOOKING_KEYS);
  const websiteSettingsSlice = useSettingsSlice(settings, WEBSITE_SETTINGS_KEYS);

  const previewUrl = profile?.slug ? `/dr/${profile.slug}` : "";
  const previewWidth = previewDevice === "desktop" ? "100%" : previewDevice === "tablet" ? "768px" : "375px";
  // The site loads its data after the frame's load event; send now and again shortly after.
  const sendPreviewRef = useRef(sendPreview);
  sendPreviewRef.current = sendPreview;
  const onPreviewLoad = useCallback(() => { const send = sendPreviewRef.current; send(); window.setTimeout(send, 1200); }, []);

  const copyUrl = () => {
    const url = `${window.location.origin}${previewUrl}`;
    navigator.clipboard.writeText(url);
    toast({ title: "URL copied!" });
  };

  return (
    <div className={`flex min-w-0 flex-col ${heightClass}`}>
      <AlertDialog open={pendingLeave} onOpenChange={(o) => !o && cancelLeave()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>You have unsaved website changes. If you leave now they will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={confirmLeave}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Top Bar */}
      <div className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4 sm:py-3 lg:static">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Globe className="h-5 w-5 shrink-0 text-royal" />
          <h1 className="truncate font-heading font-semibold text-primary">My Website</h1>
          <span className="text-xs px-2 py-0.5 rounded-pill bg-success/10 text-success font-medium">Live</span>
        </div>
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          <code className="text-xs bg-secondary px-2 py-1 rounded hidden xl:inline">{previewUrl}</code>
          <Button size="sm" variant="ghost" onClick={copyUrl} aria-label="Copy website URL" className="h-11 w-11 p-0 lg:h-9 lg:w-9"><Copy className="h-3 w-3" /></Button>
          <div className="hidden md:flex border border-border rounded-lg" role="group" aria-label="Preview width">
            <button type="button" aria-label="Desktop preview" aria-pressed={previewDevice === "desktop"} onClick={() => setPreviewDevice("desktop")} className={`flex h-11 w-11 items-center justify-center lg:h-9 lg:w-9 ${previewDevice === "desktop" ? "bg-secondary" : ""}`}><Monitor className="h-4 w-4" /></button>
            <button type="button" aria-label="Tablet preview" aria-pressed={previewDevice === "tablet"} onClick={() => setPreviewDevice("tablet")} className={`flex h-11 w-11 items-center justify-center lg:h-9 lg:w-9 ${previewDevice === "tablet" ? "bg-secondary" : ""}`}><Tablet className="h-4 w-4" /></button>
            <button type="button" aria-label="Mobile preview" aria-pressed={previewDevice === "mobile"} onClick={() => setPreviewDevice("mobile")} className={`flex h-11 w-11 items-center justify-center lg:h-9 lg:w-9 ${previewDevice === "mobile" ? "bg-secondary" : ""}`}><Smartphone className="h-4 w-4" /></button>
          </div>
          {previewUrl && (
            <a href={previewUrl} target="_blank" rel="noopener noreferrer">
              <Button size="sm" variant="ghost" className="h-11 lg:h-9"><ExternalLink className="h-3 w-3 mr-1" /> View</Button>
            </a>
          )}
          {dirty && <span role="status" className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">Unsaved changes</span>}
          {canEditWebsite && (
            <Button size="sm" onClick={() => saveAll(false)} disabled={saving} className="h-11 bg-royal hover:bg-royal/90 lg:h-9">
              <Save className="h-3 w-3 mr-1" /> {saving ? "Saving..." : "Save"}
            </Button>
          )}
        </div>
        <div className="grid w-full grid-cols-2 gap-1 rounded-lg bg-secondary p-1 lg:hidden" role="tablist" aria-label="Editor or preview">
          <button type="button" role="tab" aria-selected={mobileView === "edit"} onClick={() => setMobileView("edit")} className={`h-11 rounded-md text-sm font-medium ${mobileView === "edit" ? "bg-card shadow-sm" : "text-muted-foreground"}`}>Edit</button>
          <button type="button" role="tab" aria-selected={mobileView === "preview"} onClick={() => setMobileView("preview")} className={`h-11 rounded-md text-sm font-medium ${mobileView === "preview" ? "bg-card shadow-sm" : "text-muted-foreground"}`}>Preview</button>
        </div>
      </div>

      {/* Split Panel */}
      <div className="flex min-w-0 flex-1 lg:overflow-hidden">
        {/* Left Editor */}
        <div className={`${mobileView === "preview" ? "hidden lg:block" : "block"} w-full min-w-0 border-border bg-card p-3 sm:p-4 lg:w-[38%] lg:overflow-y-auto lg:border-r`}>
          {lastSaved && <p className="text-xs text-muted-foreground mb-3">Last saved: {lastSaved.toLocaleTimeString()}</p>}

          {isMulti && <TeamBanner />}
          <Accordion type="multiple" defaultValue={[]} className="space-y-2">
            {isMulti ? (
              <ClinicSiteItems
                settings={settings}
                updateSetting={updateSetting}
                canEdit={canEditWebsite}
                profile={profile as any}
                doctors={activeList as any[]}
                onHeroPhoto={handleHeroPhotoUpload}
                heroUpload={heroUpload}
                onHeroRetry={retryHeroUpload}
                onAboutPhoto={handleAboutPhotoUpload}
              />
            ) : (
            <>
            <HeroSection
              settings={heroSlice}
              autoHero={autoHero}
              heroDiffersFromAutomatic={heroDiffersFromAutomatic}
              onResetHero={resetHeroToAutomatic}
              fullName={profile?.full_name}
              canEdit={canEditWebsite}
              isStaff={isStaff}
              phone={phone}
              setPhone={setPhone}
              updateSetting={updateSetting}
              heroUpload={heroUpload}
              setHeroUpload={setHeroUpload}
              onHeroPhoto={handleHeroPhotoUpload}
              onHeroRetry={retryHeroUpload}
            />

            <QuickStatsSection settings={quickStatsSlice} experienceYears={profile?.experience_years} canEdit={canEditWebsite} updateSetting={updateSetting} />

            <AboutSection settings={aboutSlice} fullName={profile?.full_name} canEdit={canEditWebsite} updateSetting={updateSetting} onAboutPhoto={handleAboutPhotoUpload} onEditAbout={openAbout} />

            </>
            )}

            <ServicesSection
              services={services}
              showServices={settings.show_services}
              canEdit={canEditWebsite}
              isMulti={isMulti}
              activeList={activeList}
              updateSetting={updateSetting}
              onUpdate={updateService}
              onRemove={removeService}
              onAdd={addService}
            />

            <GallerySection showGallery={settings.show_gallery} isMulti={isMulti} canEdit={canEditWebsite} doctorId={profile?.id} updateSetting={updateSetting} />

            <HoursSection
              slotDuration={settings.slot_duration_minutes}
              workingHours={workingHours}
              setWorkingHours={setWorkingHours}
              isMulti={isMulti}
              canEdit={canEditWebsite}
              updateSetting={updateSetting}
              updateWorkingHour={updateWorkingHour}
              onReset={resetHours}
            />

            {/* Online Consultation */}
            <OnlineConsultationSection
              isPremium={isPremium}
              featuresLoading={featuresLoading}
              lockedSource={!isPremium && !featuresLoading ? sourceOf(FEATURE_KEYS.ONLINE_CONSULTATION) : undefined}
              showOnline={settings.show_online_consultation}
              onlineFee={settings.online_fee}
              onlineDuration={settings.online_duration}
              updateSetting={updateSetting}
            />

            {/* Booking Settings */}
            <BookingSection settings={bookingSlice} canEdit={canEditWebsite} updateSetting={updateSetting} />

            {/* Reviews and Blog are managed in their own tabs; only whether they show on the site is set here. */}
            <AccordionItem value="reviews" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  Reviews ({reviews.length})
                  <Switch aria-label="Show reviews section" checked={settings.show_reviews ?? true} onCheckedChange={(v) => updateSetting("show_reviews", v)} onClick={(e) => e.stopPropagation()} disabled={!canEditWebsite} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="pb-4 space-y-2">
                <p className="text-xs text-muted-foreground">Switch the reviews section on or off on your website. Pin, hide and read reviews in the Reviews tab.</p>
                {canViewReviews && (
                  <button type="button" onClick={() => guard(() => nav("/admin/my-website/reviews"))} className="inline-flex items-center gap-1 text-sm text-royal hover:underline font-medium">
                    Open Reviews &rarr;
                  </button>
                )}
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="blog" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  Blog
                  <Switch aria-label="Show blog section" checked={settings.show_blog ?? true} onCheckedChange={(v) => updateSetting("show_blog", v)} onClick={(e) => e.stopPropagation()} disabled={!canEditWebsite} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="pb-4 space-y-2">
                <p className="text-xs text-muted-foreground">Switch the blog section on or off on your website. Write and manage posts in the Blog tab.</p>
                {canViewBlog && (
                  <button type="button" onClick={() => guard(() => nav("/admin/my-website/blog"))} className="inline-flex items-center gap-1 text-sm text-royal hover:underline font-medium">
                    Open Blog Manager &rarr;
                  </button>
                )}
              </AccordionContent>
            </AccordionItem>

            {/* Website Settings */}
            <WebsiteSettingsSection
              settings={websiteSettingsSlice}
              autoTitle={autoSeo.title}
              autoDescription={autoSeo.description}
              displayUrl={profile?.slug ? clinicDisplayUrl(profile.slug) : "doctylia.com"}
              canEdit={canEditWebsite}
              updateSetting={updateSetting}
              onResetSeo={resetSeoField}
              resettingSeo={resettingSeo}
            />
          </Accordion>
        </div>

        {/* Right Preview */}
        <PreviewPane previewUrl={previewUrl} previewWidth={previewWidth} previewKey={previewKey} mobileView={mobileView} previewRef={previewRef} onLoad={onPreviewLoad} />
      </div>

      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit About / Profile</DialogTitle>
          </DialogHeader>
          <ProfilePage />
        </DialogContent>
      </Dialog>
    </div>
  );
};

const ReviewsManagePage = lazy(() => import("@/components/admin/ReviewsManagePage"));
const InquiriesPage = lazy(() => import("@/components/admin/InquiriesPage"));
const BlogPage = lazy(() => import("@/components/admin/BlogPage"));

type SiteTab = "editor" | "reviews" | "inquiries" | "blog";
const TAB_PATHS: Record<SiteTab, string> = {
  editor: "/admin/my-website",
  reviews: "/admin/my-website/reviews",
  inquiries: "/admin/my-website/inquiries",
  blog: "/admin/my-website/blog",
};

const TabFallback = () => (
  <div className="flex items-center justify-center py-24">
    <Loader2 className="h-7 w-7 animate-spin text-royal" />
  </div>
);

// My Website hosts the editor plus the modules that feed the public site: Reviews, Inquiries and Blog.
// Each tab is its own route, gated by its own permission in AdminDashboard, so links and bookmarks keep working.
const MyWebsite = () => {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { isStaff, can } = useProfile();
  const [editorDirty, setEditorDirty] = useState(false);
  // Tab switches are the only in-app exit this page controls (sidebar links cannot be blocked under BrowserRouter).
  const { guard, pendingLeave, confirmLeave, cancelLeave } = useUnsavedChangesGuard(editorDirty, { warnOnUnload: false });
  const allowed: Record<SiteTab, boolean> = {
    editor: !isStaff || can("website.view"),
    reviews: !isStaff || can("reviews.view"),
    inquiries: !isStaff || can("inquiries.view"),
    blog: !isStaff || can("blog.view"),
  };
  const visible = (Object.keys(TAB_PATHS) as SiteTab[]).filter((t) => allowed[t]);
  const fromPath = (Object.keys(TAB_PATHS) as SiteTab[]).find((t) => t !== "editor" && pathname.replace(/\/$/, "") === TAB_PATHS[t]);
  // A staff login without website access that lands on the base URL is shown the first tab it may open.
  const active: SiteTab = fromPath ?? (allowed.editor ? "editor" : visible[0] ?? "editor");

  return (
    <div className="min-w-0">
      <AlertDialog open={pendingLeave} onOpenChange={(o) => !o && cancelLeave()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>You have unsaved website changes. If you leave now they will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={confirmLeave}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {visible.length > 1 && (
        <div className="border-b border-border bg-card px-3 py-2 sm:px-4">
          <Tabs value={active} onValueChange={(v) => guard(() => nav(TAB_PATHS[v as SiteTab]))}>
            <TabsList className="h-11 max-w-full overflow-x-auto bg-secondary" aria-label="My Website sections">
              {allowed.editor && <TabsTrigger value="editor" className="gap-1.5"><Globe className="h-3.5 w-3.5" /> Website Editor</TabsTrigger>}
              {allowed.reviews && <TabsTrigger value="reviews" className="gap-1.5"><MessageSquare className="h-3.5 w-3.5" /> Reviews</TabsTrigger>}
              {allowed.inquiries && <TabsTrigger value="inquiries" className="gap-1.5"><Mail className="h-3.5 w-3.5" /> Inquiries</TabsTrigger>}
              {allowed.blog && <TabsTrigger value="blog" className="gap-1.5"><FileText className="h-3.5 w-3.5" /> Blog</TabsTrigger>}
            </TabsList>
          </Tabs>
        </div>
      )}
      {active === "editor" ? (
        <WebsiteEditor heightClass={visible.length > 1 ? "lg:h-[calc(100vh-3.5rem-4.25rem)]" : "lg:h-[calc(100vh-3.5rem)]"} onDirtyChange={setEditorDirty} />
      ) : (
        <Suspense fallback={<TabFallback />}>
          {active === "reviews" && <ReviewsManagePage />}
          {active === "inquiries" && <InquiriesPage />}
          {active === "blog" && <BlogPage />}
        </Suspense>
      )}
    </div>
  );
};

export default MyWebsite;
