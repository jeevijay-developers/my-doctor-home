// The prescribing AI helper, browser side. Only the five fields of AssistLine ever leave the browser: no
// patient, clinic, diagnosis or drug id. The erx-ai-assist function checks the switches and the text again.
import { supabase } from "@/integrations/supabase/client";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { doseKind, doseText } from "@/lib/rx/medicineLine";

export type AssistLanguage = "en" | "hi";
export type AssistLine = { name: string; dose?: string; frequency?: string; duration?: string; instruction?: string };
export type DraftResult = { ok: true; text: string } | { ok: false; message: string };

/** Lines must already be complete (validateMedicines): a dropped or half-typed dose would be described wrongly. */
export function linesForAssist(medicines: MedicineItem[]): AssistLine[] {
  return medicines.filter((m) => m.name.trim()).map((m) => {
    const name = m.name.trim();
    const strength = m.strength.trim();
    const kind = doseKind(m);
    // Each tapering step has its own amount, so a taper keeps its amounts inside the frequency text.
    const taper = kind === "taper";
    const dose = !taper && m.dose_amount ? doseText(m).split("·")[0].trim() : "";
    const frequency = doseText({ ...m, durationDays: 0, dose_amount: taper ? m.dose_amount : undefined });
    const days = !taper && kind !== "stat" && m.durationDays > 0 ? m.durationDays : 0;
    const instruction = m.instruction?.trim();
    return {
      name: strength && !name.toLowerCase().includes(strength.toLowerCase()) ? `${name} ${strength}` : name,
      ...(dose ? { dose } : {}),
      ...(frequency ? { frequency } : {}),
      ...(days ? { duration: `${days} day${days === 1 ? "" : "s"}` } : {}),
      ...(instruction ? { instruction } : {}),
    };
  });
}

// types.ts lags the new table and function, so they are reached through a cast.
type UntypedDb = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => { maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }> };
    };
  };
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
const db = () => supabase as unknown as UntypedDb;

/** True only when smart prescribing, the platform switch and this clinic's switch are all on; null if unknown. */
export async function checkAiAccess(): Promise<boolean | null> {
  try {
    const { data, error } = await db().rpc("clinic_erx_ai_enabled", { _doctor_id: null });
    return error ? null : data === true;
  } catch {
    return null;
  }
}

export async function fetchAiAccess(): Promise<boolean> {
  return (await checkAiAccess()) === true;
}

/** The clinic's own switch (no row means off); null when it could not be read. */
export async function fetchAiClinicSwitch(clinicId: string): Promise<boolean | null> {
  try {
    const { data, error } = await db().from("erx_ai_clinic_settings").select("enabled").eq("doctor_id", clinicId).maybeSingle();
    return error ? null : (data as { enabled?: boolean } | null)?.enabled === true;
  } catch {
    return null;
  }
}

const FAILED = "Could not write a draft. Please try again.";
const TIMEOUT_MS = 45_000; // the function itself gives up on the model after 30 s

async function failureMessage(error: unknown): Promise<string> {
  const res = (error as { context?: unknown } | null)?.context;
  if (!(res instanceof Response)) return FAILED;
  const body = (await res.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
  if (body?.code === "AI_OFF") return "The AI helper is switched off for this clinic.";
  if (res.status === 429) return "The limit for AI drafts is reached. Please try again later.";
  if (res.status === 401) return "Your session has expired. Please sign in again.";
  // The function's 400 and 403 texts never repeat what was sent, so they are safe to show.
  if ((res.status === 400 || res.status === 403) && typeof body?.error === "string") return body.error;
  return FAILED;
}

export async function draftInstructions(lines: AssistLine[], language: AssistLanguage): Promise<DraftResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { data, error } = await Promise.race([
      supabase.functions.invoke("erx-ai-assist", { body: { language, lines } }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS); }),
    ]);
    if (error) return { ok: false, message: await failureMessage(error) };
    const text = (data as { text?: unknown } | null)?.text;
    return typeof text === "string" && text.trim() ? { ok: true, text } : { ok: false, message: FAILED };
  } catch {
    return { ok: false, message: FAILED };
  } finally {
    clearTimeout(timer);
  }
}
