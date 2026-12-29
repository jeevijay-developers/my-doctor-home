// Guideline suggestions: medicines listed for the typed diagnosis in reviewed public sources, already checked against
// this patient by the database (get_rx_kb_suggestions). Nothing here adds anything to a prescription.
// Any failure, or the feature being off, means "show nothing".
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { cleanDiagnosis, diagnosisBigEnough, SUGGESTION_DEBOUNCE_MS } from "./suggestions";

export interface GuidelineWarning { tier: string; code: string; message: string }
export interface GuidelineItem {
  recId: string;
  medicine: string;
  drugId: string | null;
  condition: string;
  listType: string | null;
  childrenList: boolean;
  restrictions: string | null;
  schedule: string;
  warnings: GuidelineWarning[];
  sourceTitle: string;
  attribution: string;
  reviewedOn: string | null;
  indiaNote: string | null;
  citation: string | null;
}
export type GuidelineAnswer =
  | { state: "none" }
  | { state: "needs_patient" }
  | { state: "ok"; items: GuidelineItem[]; matched: { condition: string; how: string }[]; hidden: number; notChecked: string[] };

export const GUIDELINE_CACHE_MS = 60_000;

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc: Rpc = (fn, args) => (supabase as unknown as { rpc: Rpc }).rpc(fn, args);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseGuidelineAnswer(data: unknown): GuidelineAnswer {
  const d = obj(data);
  if (d.error === "PATIENT_REQUIRED") return { state: "needs_patient" };
  if (d.ok !== true) return { state: "none" };
  const items: GuidelineItem[] = [];
  for (const raw of arr(d.items)) {
    const i = obj(raw);
    const source = obj(i.source);
    const recId = str(i.rec_id);
    const medicine = str(i.medicine);
    if (!recId || !medicine) continue;
    items.push({
      recId, medicine,
      drugId: typeof i.drug_id === "string" && UUID.test(i.drug_id) ? i.drug_id : null,
      condition: str(i.condition) ?? "",
      listType: str(i.list_type),
      childrenList: i.children_list === true,
      restrictions: str(i.restrictions),
      schedule: str(i.schedule) ?? "unknown",
      warnings: arr(i.warnings).map(obj).flatMap((w) =>
        str(w.message) ? [{ tier: str(w.tier) ?? "warn", code: str(w.code) ?? "", message: w.message as string }] : []),
      sourceTitle: str(source.title) ?? "",
      attribution: str(source.attribution) ?? "",
      reviewedOn: str(i.reviewed_on),
      indiaNote: str(i.india_note),
      citation: str(i.citation),
    });
  }
  return {
    state: "ok", items,
    matched: arr(d.matched).map(obj).map((m) => ({ condition: str(m.condition) ?? "", how: str(m.how) ?? "" })),
    hidden: Number(d.hidden_for_patient) || 0,
    notChecked: arr(d.not_checked).filter((x): x is string => typeof x === "string"),
  };
}

const cache = new Map<string, { at: number; value: GuidelineAnswer }>();
export const clearGuidelineCache = () => cache.clear();

export type GuidelineInput = {
  practitionerId: string | null;
  diagnosis: string;
  patientId: string;
  consultMode: string;
  medicines: MedicineItem[];
  /** Clinic + login, so a cached answer is never read by another login. */
  scope: string;
};

const NONE: GuidelineAnswer = { state: "none" };

export function useGuidelineSuggestions(input: GuidelineInput, enabled: boolean): { answer: GuidelineAnswer; refresh: () => void } {
  const clean = cleanDiagnosis(input.diagnosis);
  const active = enabled && diagnosisBigEnough(clean);
  const lines = input.medicines.filter((m) => m.name.trim());
  const key = JSON.stringify([input.scope, input.practitionerId ?? "", clean.toLowerCase(), input.patientId, input.consultMode, lines]);
  const [state, setState] = useState<{ key: string; answer: GuidelineAnswer } | null>(null);
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => { cache.clear(); setNonce((n) => n + 1); }, []);

  // The patient record may have been changed in another tab: ask again on return.
  useEffect(() => {
    if (!active) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [active, refresh]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < GUIDELINE_CACHE_MS) { setState({ key, answer: hit.value }); return; }
    const timer = setTimeout(async () => {
      let answer: GuidelineAnswer = NONE;
      try {
        const { data, error } = await rpc("get_rx_kb_suggestions", {
          _practitioner_id: input.practitionerId ?? null, _diagnosis: clean, _patient_id: input.patientId || null,
          _consult_mode: input.consultMode || null, _medicines: JSON.parse(key)[5], _limit: 5,
        });
        if (!error) {
          answer = parseGuidelineAnswer(data);
          if (cache.size > 100) cache.clear();
          cache.set(key, { at: Date.now(), value: answer });
        }
      } catch { /* show nothing */ }
      if (live) setState({ key, answer });
    }, SUGGESTION_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
    // `key` holds every input of the call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, nonce]);

  return useMemo(() => ({ answer: active && state?.key === key ? state.answer : NONE, refresh }), [active, state, key, refresh]);
}

export async function listConditions(clinicId: string, query: string): Promise<{ id: string; label: string }[]> {
  const { data, error } = await rpc("kb_list_conditions", { _doctor: clinicId, _query: query });
  if (error) return [];
  return arr(data).map(obj).flatMap((r) => (str(r.id) && str(r.label) ? [{ id: r.id as string, label: r.label as string }] : []));
}

export async function linkClinicTerm(typed: string, conditionId: string): Promise<boolean> {
  const { error } = await rpc("kb_link_clinic_term", { _typed: typed, _condition_id: conditionId });
  return !error;
}
