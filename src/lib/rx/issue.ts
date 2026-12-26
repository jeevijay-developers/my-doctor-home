// Issued prescriptions: a prescription is issued when it leaves the clinic (print, PDF, share link,
// dispense) and from then on only changes through an amendment. The database owns the rules.
import { supabase } from "@/integrations/supabase/client";

type RpcAnswer = { data: unknown; error: { message: string } | null };
// types.ts lags the new RPCs and table, so these calls are cast.
type Untyped = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<RpcAnswer>;
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, v: string) => { order: (col: string, o: { ascending: boolean }) => PromiseLike<RpcAnswer> };
    };
  };
};
const db = () => supabase as unknown as Untyped;

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function callRpc(fn: string, args: Record<string, unknown>): Promise<RpcAnswer> {
  try {
    return await db().rpc(fn, args);
  } catch (e) {
    return { data: null, error: { message: errorText(e) } };
  }
}

export type IssueResult = { issued: boolean; reason?: string; verify_code?: string };

/** Longest anyone waits for issue_prescription. The call itself carries on in the background. */
const ISSUE_WAIT_MS = 1500;

/** Marks a prescription issued (safe to repeat). Never throws and always answers; callers ignore a failure. */
export async function issuePrescription(id: string): Promise<IssueResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RpcAnswer>((resolve) => {
    timer = setTimeout(() => resolve({ data: null, error: { message: "TIMEOUT" } }), ISSUE_WAIT_MS);
  });
  const { data, error } = await Promise.race([callRpc("issue_prescription", { _id: id }), timeout]);
  clearTimeout(timer);
  if (error) {
    console.debug("issue_prescription failed", error.message);
    return { issued: false, reason: error.message };
  }
  const d = data as Partial<IssueResult> | null;
  return {
    issued: d?.issued === true,
    ...(d?.reason ? { reason: d.reason } : {}),
    ...(d?.verify_code ? { verify_code: d.verify_code } : {}),
  };
}

const erxByClinic = new Map<string, Promise<boolean>>();
/** A check still unanswered after this long is no longer shared, so the next action asks again. */
const CHECK_STALE_MS = 10_000;

/**
 * Whether smart prescribing is on for the clinic: the answer useErxAccess gives, but one an action can
 * await, so an action taken before the hook has loaded is not missed. One call per clinic; a failed
 * check is false and is not remembered. Never throws.
 */
export function ensureErxEnabled(clinicId: string): Promise<boolean> {
  const known = erxByClinic.get(clinicId);
  if (known) return known;
  const forget = () => { if (erxByClinic.get(clinicId) === check) erxByClinic.delete(clinicId); };
  const stale = setTimeout(forget, CHECK_STALE_MS);
  const check: Promise<boolean> = callRpc("clinic_erx_enabled", { _doctor_id: clinicId }).then(({ data, error }) => {
    clearTimeout(stale);
    if (error) forget();
    return !error && data === true;
  });
  erxByClinic.set(clinicId, check);
  return check;
}

/** Test helper: the answers live as long as the page. */
export const clearErxEnabledCache = () => erxByClinic.clear();

/**
 * For the print, download, share and dispense handlers: issues when smart prescribing is on. Call it
 * without awaiting (`void`), so a slow or failing server never holds up the action. Never throws.
 */
export async function issueIfErxOn(clinicId: string | null | undefined, id: string | null | undefined): Promise<void> {
  if (!clinicId || !id) return;
  if (await ensureErxEnabled(clinicId)) await issuePrescription(id);
}

export type AmendResult = { ok: boolean; version?: number; error?: string };

/** Changes an issued prescription and keeps the old state. Never throws; show `friendlyRxError(error)`. */
export async function amendPrescription(id: string, patch: Record<string, unknown>, reason: string): Promise<AmendResult> {
  const { data, error } = await callRpc("amend_prescription", { _id: id, _patch: patch, _reason: reason });
  if (error) return { ok: false, error: error.message };
  const d = data as { ok?: boolean; version?: number } | null;
  return { ok: d?.ok === true, ...(d?.version !== undefined ? { version: d.version } : {}) };
}

export type PrescriptionVersion = {
  id: string;
  version: number;
  snapshot: Record<string, unknown>;
  reason: string;
  changed_by: string | null;
  created_at: string;
};

/** Earlier states, newest first. Never throws; `error` is set when they could not be loaded. */
export async function listVersions(id: string): Promise<{ versions: PrescriptionVersion[]; error?: string }> {
  try {
    const { data, error } = await db().from("prescription_versions")
      .select("id, version, snapshot, reason, changed_by, created_at")
      .eq("prescription_id", id)
      .order("version", { ascending: false });
    if (error) return { versions: [], error: error.message };
    return { versions: (data ?? []) as PrescriptionVersion[] };
  } catch (e) {
    return { versions: [], error: errorText(e) };
  }
}

const MESSAGES: Record<string, string> = {
  RX_ISSUED_LOCKED: "This prescription was issued. Use Amend and give a reason.",
  REASON_REQUIRED: "Give a reason for the change (5 to 300 characters).",
};

/** User-facing text for a prescription error code found anywhere in `message`; null if none. */
export function friendlyRxError(message: string | null | undefined): string | null {
  const code = Object.keys(MESSAGES).find((c) => message?.includes(c));
  return code ? MESSAGES[code] : null;
}
