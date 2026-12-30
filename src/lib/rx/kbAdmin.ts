// Reading and reviewing the guideline knowledge tables (superadmin). Every write is a database function that only the
// platform owner may call; reads go through row-level security.
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type KbRecommendation = Tables<"kb_recommendations"> & { kb_conditions: { label: string; icd11_code: string | null } | null };
export type KbTerm = Tables<"kb_condition_terms">;
export type KbSource = Tables<"kb_sources">;
export type KbRelease = Tables<"kb_releases">;
export type KbDrug = { id: string; generic_name: string; strength: string | null; form: string; schedule_class: string; schedule_known: boolean };

export const KB_PAGE = 50;
export const KB_FILTERS = [
  ["review", "Needs review"], ["changed", "Changed in a new release"], ["off", "Approved, off"], ["live", "Live"], ["retired", "Retired"],
] as const;
export type KbFilter = (typeof KB_FILTERS)[number][0];

const MESSAGES: Record<string, string> = {
  FORBIDDEN: "Only the platform owner can do this.",
  STALE: "This row changed since you opened it. Close it and open it again.",
  SCHEDULE_UNCHECKED: "Choose the schedule you checked first.",
  REVIEW_REQUIRED: "Approve it before switching it on.",
  ROW_RETIRED: "This row is not in the latest release.",
  CITATION_REQUIRED: "A citation is required for a row you write.",
  DUPLICATE_ROW: "That row already exists.",
  DUPLICATE_CONDITION: "That condition already exists.",
  DUPLICATE_TERM: "That wording is already listed.",
  DRUG_INVALID: "Choose a generic entry from the drug list.",
};
export const kbMessage = (code: string) => MESSAGES[code] ?? code;

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Calls a knowledge function; a refusal is thrown with a readable message. */
export async function kbRpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase as unknown as { rpc: Rpc }).rpc(fn, args);
  if (error) throw new Error(kbMessage(error.message));
  return data as T;
}

const likeSafe = (s: string) => s.replace(/[%_,()\\]/g, " ").trim();

export async function listRecommendations(filter: KbFilter, medicine: string, condition: string, page: number) {
  let q = supabase.from("kb_recommendations").select("*, kb_conditions!inner(label, icd11_code)", { count: "exact" });
  if (filter === "retired") q = q.eq("is_active", false);
  else {
    q = q.eq("is_active", true);
    if (filter === "live") q = q.eq("enabled", true);
    if (filter === "off") q = q.eq("enabled", false).not("reviewed_on", "is", null);
    if (filter === "review") q = q.is("reviewed_on", null);
    if (filter === "changed") q = q.is("reviewed_on", null).gt("version", 1);
  }
  if (likeSafe(medicine)) q = q.ilike("medicine", `%${likeSafe(medicine)}%`);
  if (likeSafe(condition)) q = q.ilike("kb_conditions.label", `%${likeSafe(condition)}%`);
  const { data, error, count } = await q.order("condition_id").order("medicine").order("id").range(page * KB_PAGE, page * KB_PAGE + KB_PAGE - 1);
  if (error) throw new Error(error.message);
  return { rows: (data ?? []) as unknown as KbRecommendation[], count: count ?? 0 };
}

export async function getRecommendation(id: string): Promise<KbRecommendation | null> {
  const { data, error } = await supabase.from("kb_recommendations").select("*, kb_conditions!inner(label, icd11_code)").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as KbRecommendation | null;
}

export async function getRecommendationsByIds(ids: string[]): Promise<KbRecommendation[]> {
  const rows: KbRecommendation[] = [];
  const valid = [...new Set(ids)].filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id));
  for (let i = 0; i < valid.length; i += 100) {
    const { data, error } = await supabase.from("kb_recommendations").select("*, kb_conditions!inner(label, icd11_code)").in("id", valid.slice(i, i + 100));
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as unknown as KbRecommendation[]));
  }
  return rows;
}

export async function listTerms(conditionId: string): Promise<KbTerm[]> {
  const { data, error } = await supabase.from("kb_condition_terms").select("*").eq("condition_id", conditionId).order("term");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function loadOverview() {
  const [sources, releases, setting] = await Promise.all([
    supabase.from("kb_sources").select("*").order("code"),
    supabase.from("kb_releases").select("*").order("load_no", { ascending: false }).limit(5),
    supabase.from("platform_settings").select("value").eq("key", "erx_kb_suggestions_enabled").maybeSingle(),
  ]);
  const error = sources.error ?? releases.error ?? setting.error;
  if (error) throw new Error(error.message);
  return { sources: sources.data ?? [], releases: releases.data ?? [], enabled: setting.data?.value === true };
}

export const searchGenericDrugs = (query: string) => kbRpc<KbDrug[]>("kb_search_generic_drugs", { _query: query });

export const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
