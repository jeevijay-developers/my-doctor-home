import { supabase } from "@/integrations/supabase/client";
import { PUBLIC_PROFILE_COLUMNS } from "@/lib/publicProfileColumns";
import type { Tables } from "@/integrations/supabase/types";
import type { PublicPractitioner } from "@/lib/practitioners/types";

/** One get_public_practitioners call. supabase-js resolves {error} instead of throwing, so check both. */
export async function fetchPractitioners(doctorId: string): Promise<{ list: PublicPractitioner[]; error: unknown }> {
  try {
    const res = await supabase.rpc("get_public_practitioners", { _doctor_id: doctorId });
    if (res?.error) return { list: [], error: res.error };
    return { list: (Array.isArray(res?.data) ? res.data : []) as unknown as PublicPractitioner[], error: null };
  } catch (e) {
    return { list: [], error: e };
  }
}

export async function fetchDoctorProfile(slug: string) {
  const { data } = await supabase
    .from("profiles").select(PUBLIC_PROFILE_COLUMNS)
    .eq("slug", slug).eq("onboarding_completed", true).maybeSingle();
  // Explicit column list (anon cannot read the sensitive columns); typed as the full row.
  return data as unknown as Tables<"profiles"> | null;
}

export function fetchDoctorBundle(id: string) {
  return Promise.all([
    supabase.from("services").select("*").eq("doctor_id", id).eq("active", true).order("sort_order"),
    supabase.from("packages").select("*").eq("doctor_id", id).eq("active", true).order("sort_order"),
    supabase.from("reviews").select("*").eq("doctor_id", id).eq("is_visible", true).order("is_pinned", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("gallery_photos").select("*").eq("doctor_id", id).order("sort_order"),
    supabase.from("website_settings").select("*").eq("doctor_id", id).single(),
    supabase.from("working_hours").select("*").eq("doctor_id", id).order("day_of_week"),
    supabase.rpc("doctor_has_premium_access", { _doctor_id: id }),
    // A failed doctor lookup must never break the page: it then works as a single-doctor site.
    fetchPractitioners(id),
  ]);
}

export type DoctorBundle = Awaited<ReturnType<typeof fetchDoctorBundle>>;
export type DoctorFlags = Record<string, boolean>;
export type DoctorSiteData = {
  profile: Awaited<ReturnType<typeof fetchDoctorProfile>>;
  bundle: DoctorBundle | null;
  /** Feature flags that came with the page call; null = not loaded, ask separately. */
  flags: DoctorFlags | null;
};
export type DoctorPrefetch = { slug: string; startedAt: number; promise: Promise<DoctorSiteData> };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown) => (Array.isArray(v) ? v : []);

/** Turns the get_public_doctor_page answer into the shape the page already consumes. Null when it is not usable. */
export function adaptDoctorPage(json: unknown): DoctorSiteData | null {
  if (!isObj(json) || !isObj(json.profile) || typeof json.profile.id !== "string") return null;
  const bundle = [
    { data: arr(json.services) },
    { data: arr(json.packages) },
    { data: arr(json.reviews) },
    { data: arr(json.gallery) },
    { data: isObj(json.settings) ? json.settings : null },
    { data: arr(json.working_hours) },
    { data: json.premium === true },
    { list: arr(json.practitioners) as PublicPractitioner[], error: null },
  ] as unknown as DoctorBundle;
  const flags: DoctorFlags = Object.fromEntries(
    arr(json.flags).map((f: any) => [f?.feature_key, f?.effective_enabled === true]),
  );
  return { profile: json.profile as unknown as Tables<"profiles">, bundle, flags };
}

/** Same content = same signature (used to skip a re-render when the live answer equals the embedded one). */
export function doctorSiteSignature(s: DoctorSiteData): string {
  return JSON.stringify([s.profile, s.bundle, s.flags]);
}

export const EMBEDDED_PAGE_ID = "__doctor_page__";

/**
 * The server-rendered HTML of /dr/:slug carries the get_public_doctor_page answer in a JSON script tag.
 * One-shot and only for the slug it was rendered for; null in every other case (other pages, tests, a
 * tag that does not parse), and the page then loads from the network as before.
 */
export function takeEmbeddedDoctorPage(slug: string): DoctorSiteData | null {
  if (typeof document === "undefined") return null;
  const el = document.getElementById(EMBEDDED_PAGE_ID);
  if (!el) return null;
  el.remove();
  try {
    const site = adaptDoctorPage(JSON.parse(el.textContent || ""));
    return site && (site.profile as { slug?: string } | null)?.slug === slug ? site : null;
  } catch {
    return null;
  }
}

/**
 * Loads a doctor's page data in ONE call (get_public_doctor_page). Anything unexpected (function missing,
 * error, odd answer) falls back to the original queries, so the page never depends on the new call.
 */
export async function loadDoctorSite(slug: string): Promise<DoctorSiteData> {
  try {
    const res = await (supabase.rpc as any)("get_public_doctor_page", { _slug: slug });
    if (res && !res.error) {
      // A null answer (unknown or old slug) is rare, so the original lookup confirms it.
      const adapted = adaptDoctorPage(res.data);
      if (adapted) return adapted;
    }
  } catch {
    // fall through to the original queries
  }
  const profile = await fetchDoctorProfile(slug);
  return { profile, bundle: profile ? await fetchDoctorBundle(profile.id) : null, flags: null };
}

let pending: DoctorPrefetch | null = null;
const MAX_AGE_MS = 15_000;

/**
 * Starts the profile -> data requests of a doctor page before the page's JavaScript has even
 * downloaded, so they overlap with that download instead of following it. DoctorProvider takes the
 * result with takeDoctorPrefetch(); nothing else changes (same queries, same order).
 */
export function startDoctorPrefetch(slug: string) {
  const promise = loadDoctorSite(slug);
  promise.catch(() => {});
  pending = { slug, startedAt: Date.now(), promise };
}

/** Pages that render a doctor site from the URL: /dr/:slug (the old /doctor/ addresses only redirect). */
export function prefetchForPath(pathname: string) {
  const m = /^\/dr\/([^/]+)\/?$/.exec(pathname);
  if (!m) return;
  try {
    startDoctorPrefetch(decodeURIComponent(m[1]));
  } catch {
    // A malformed escape is just not a slug; the page loads normally.
  }
}

/** One-shot: returns the prefetch for this slug if it is fresh, otherwise null. */
export function takeDoctorPrefetch(slug: string): DoctorPrefetch | null {
  const p = pending;
  pending = null;
  if (!p || p.slug !== slug || Date.now() - p.startedAt > MAX_AGE_MS) return null;
  return p;
}
