// Superadmin wrappers for the prescribing safety rules (erx_rules). Reads go straight to the table
// (admins can SELECT); every write goes through the three RPCs. types.ts lags new tables and RPCs,
// so calls are cast, like rxStock.ts does.
import { supabase } from "@/integrations/supabase/client";

export const RULE_KINDS = [
  "schedule_policy",
  "allergy_class",
  "interaction",
  "dose_limit",
  "banned_combo",
  "pregnancy",
  "kidney",
  "elderly",
] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export const RULE_SEVERITIES = ["block", "warn", "info"] as const;
export type RuleSeverity = (typeof RULE_SEVERITIES)[number];

export interface ErxRule {
  id: string;
  kind: RuleKind;
  name: string;
  params: Record<string, unknown>;
  severity: RuleSeverity;
  source: string;
  enabled: boolean;
  reviewed_by: string | null;
  reviewed_on: string | null;
  notes: string | null;
  version: number;
}

export interface RuleInput {
  id?: string;
  kind: RuleKind;
  name: string;
  params: Record<string, unknown>;
  severity: RuleSeverity;
  source: string;
  notes?: string | null;
}

// A plain shape (not a union) so callers can read `error` and `data` whatever the compiler strictness.
export interface RulesResult<T = undefined> {
  ok: boolean;
  data?: T;
  error?: string;
}

/** A short example of `params` for each kind, shown under the textarea. */
export const PARAMS_EXAMPLES: Record<RuleKind, string> = {
  schedule_policy: '{"schedules":["x","ndps"],"consult_modes":["video","audio","chat"]}',
  allergy_class: '{"label":"Penicillins","members":["penicillin","amoxicillin"]}',
  interaction: '{"a":["warfarin"],"b":["aspirin"],"note":"Bleeding risk"}',
  dose_limit: '{"generic":"paracetamol","max_daily_mg":4000,"min_age_years":12}',
  banned_combo: '{"ingredients":["drug one","drug two"]}',
  pregnancy: '{"generic":"isotretinoin","applies_to":"pregnant"}',
  kidney: '{"generic":"metformin","min_stage":"severe"}',
  elderly: '{"generic":"diazepam","min_age":65}',
};

const MESSAGES: Record<string, string> = {
  FORBIDDEN: "You do not have permission to change safety rules.",
  REVIEW_REQUIRED: "A clinician must review this rule before it can be enabled. Use Mark reviewed first.",
  INVALID_VALUE: "Invalid value.",
  INVALID_KIND: "Choose a valid rule kind.",
  INVALID_SEVERITY: "Choose a valid severity.",
  INVALID_NAME: "Enter a name of 1 to 200 characters.",
  SOURCE_REQUIRED: "Enter the source of this rule.",
  INVALID_PARAMS: "The parameters do not match this kind of rule. Check the example below the box.",
  INVALID_REVIEW: "Enter the reviewer's name and a date that is not in the future.",
  PAYLOAD_INVALID: "The rule could not be read. Check the fields and try again.",
  DUPLICATE_RULE: "A rule of this kind with this name already exists.",
  RULE_NOT_FOUND: "This rule no longer exists. Reload the list.",
};

/** Turns a server error (PostgREST puts the RAISE text in `message`) into readable text. */
export function ruleErrorMessage(err: { message?: string } | string | null | undefined): string {
  const raw = typeof err === "string" ? err : (err?.message ?? "");
  const code = Object.keys(MESSAGES).find((c) => raw.includes(c));
  return code ? MESSAGES[code] : "Something went wrong. Please try again.";
}

type RpcResult = { data: unknown; error: { message: string } | null };
type Untyped = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
  from: (t: string) => { select: (c: string) => { order: (c: string, o?: Record<string, unknown>) => { order: (c: string) => Promise<RpcResult> } } };
};
const db = () => supabase as unknown as Untyped;

const asRule = (r: Record<string, unknown>): ErxRule => ({
  id: String(r.id),
  kind: r.kind as RuleKind,
  name: String(r.name ?? ""),
  params: r.params && typeof r.params === "object" ? (r.params as Record<string, unknown>) : {},
  severity: r.severity as RuleSeverity,
  source: String(r.source ?? ""),
  enabled: r.enabled === true,
  reviewed_by: typeof r.reviewed_by === "string" ? r.reviewed_by : null,
  reviewed_on: typeof r.reviewed_on === "string" ? r.reviewed_on : null,
  notes: typeof r.notes === "string" ? r.notes : null,
  version: typeof r.version === "number" ? r.version : 1,
});

export async function listRules(): Promise<RulesResult<ErxRule[]>> {
  try {
    const { data, error } = await db().from("erx_rules").select("*").order("kind", { ascending: true }).order("name");
    if (error) return { ok: false, error: ruleErrorMessage(error) };
    const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    return { ok: true, data: rows.map(asRule) };
  } catch {
    return { ok: false, error: ruleErrorMessage(null) };
  }
}

async function call(fn: string, args: Record<string, unknown>): Promise<RpcResult> {
  try {
    return await db().rpc(fn, args);
  } catch {
    return { data: null, error: { message: "" } };
  }
}

/** Creates a rule, or changes the one named by `rule.id`. The server never enables it. */
export async function saveRule(rule: RuleInput): Promise<RulesResult<string>> {
  const payload: Record<string, unknown> = {
    kind: rule.kind,
    name: rule.name.trim(),
    params: rule.params,
    severity: rule.severity,
    source: rule.source.trim(),
  };
  if (rule.id) payload.id = rule.id;
  // Left out keeps the stored notes; an explicit value (even null) replaces them.
  if (rule.notes !== undefined) payload.notes = rule.notes;
  const { data, error } = await call("upsert_erx_rule", { _rule: payload });
  if (error) return { ok: false, error: ruleErrorMessage(error) };
  return { ok: true, data: String(data ?? "") };
}

export async function setEnabled(id: string, on: boolean): Promise<RulesResult> {
  const { error } = await call("set_erx_rule_enabled", { _id: id, _enabled: on });
  return error ? { ok: false, error: ruleErrorMessage(error) } : { ok: true };
}

/** `on` is a YYYY-MM-DD date. */
export async function markReviewed(id: string, reviewer: string, on: string): Promise<RulesResult> {
  const { error } = await call("mark_erx_rule_reviewed", { _id: id, _reviewer: reviewer.trim(), _on: on });
  return error ? { ok: false, error: ruleErrorMessage(error) } : { ok: true };
}

/** Parses the params textarea: must be a JSON object. */
export function parseParams(text: string): { ok: boolean; value?: Record<string, unknown>; error?: string } {
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return { ok: true, value: v as Record<string, unknown> };
  } catch {
    /* fall through */
  }
  return { ok: false, error: "Parameters must be a JSON object, for example the one shown below the box." };
}
