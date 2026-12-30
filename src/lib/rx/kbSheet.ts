// The filled guideline review sheet (tools/kb-import/make-review-sheet.py): reading it, working out what it asks for
// against the rows as they are now, and applying that through the same owner-only functions the review screen uses.
import type { KbRecommendation, KbTerm } from "./kbAdmin";

export type Sheet = { sheet: string; data: unknown[][] };
export type MedRow = { id: string; condition: string; medicine: string; forms: string; limits: string; decision: "approve" | "reject" | ""; schedule: string };
export type NameRow = { condition: string; keep: "yes" | "no" | ""; names: string[] };
export type ReviewSheet = { reviewer: string; registration: string; date: string; meds: MedRow[]; names: NameRow[] };

export type Plan = {
  approve: { current: KbRecommendation; schedule: string }[];
  reject: KbRecommendation[];
  terms: { conditionId: string; condition: string; names: string[] }[];
  undecided: number;
  skipped: string[];
};

export type ApplyResult = { approved: number; rejected: number; names: number; failures: string[] };
export type Review = { reviewer: string; registration: string; date: string; enable: boolean };
export type Deps = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  listTerms: (conditionId: string) => Promise<KbTerm[]>;
};

const MAX_ROWS = 1000;
const SCHEDULES = ["none", "h", "h1", "x", "ndps", "unknown"];
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const same = (a: unknown, b: unknown) => clean(a).toLowerCase() === clean(b).toLowerCase();

const isoDate = (v: unknown): string => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  const s = clean(v);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : s;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
  return d && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : "";
};

/** The rows under a header line, read by column name so a moved column does not shift the answers. */
function table(sheets: Sheet[], name: string, columns: string[]): Record<string, string>[] {
  const data = sheets.find((s) => s.sheet === name)?.data;
  if (!data) throw new Error(`The file has no "${name}" sheet. Upload the review sheet.`);
  const header = (data[0] ?? []).map(clean);
  const missing = columns.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`The "${name}" sheet has no column "${missing[0]}".`);
  if (data.length > MAX_ROWS + 1) throw new Error(`The "${name}" sheet has more than ${MAX_ROWS} rows.`);
  return data.slice(1)
    .filter((r) => r.some((c) => clean(c)))
    .map((r) => Object.fromEntries(columns.map((c) => [c, clean(r[header.indexOf(c)])])));
}

export function parseReviewSheet(sheets: Sheet[]): ReviewSheet {
  const intro = sheets.find((s) => s.sheet === "Read first")?.data ?? [];
  const answer = (label: string) => intro.find((r) => clean(r[0]).startsWith(label))?.[1];
  const meds = table(sheets, "Medicines",
    ["Condition (WHO name)", "Medicine", "Forms in the WHO list", "WHO limits", "Approve / Reject", "India schedule", "Row ID"]);
  const names = table(sheets, "Condition names",
    ["Condition (WHO name)", "Keep this condition? (Yes / No)", "Other names you would type, separated by commas"]);
  return {
    reviewer: clean(answer("Reviewer name")),
    registration: clean(answer("Medical registration")),
    date: isoDate(answer("Date of review")),
    meds: meds.map((r) => {
      const decision = r["Approve / Reject"].toLowerCase();
      return {
        id: r["Row ID"], condition: r["Condition (WHO name)"], medicine: r.Medicine,
        forms: r["Forms in the WHO list"], limits: r["WHO limits"],
        decision: decision === "approve" || decision === "reject" ? decision : "",
        schedule: r["India schedule"].toLowerCase(),
      };
    }),
    names: names.map((r) => {
      const keep = r["Keep this condition? (Yes / No)"].toLowerCase();
      return {
        condition: r["Condition (WHO name)"],
        keep: keep === "yes" || keep === "no" ? keep : "",
        names: r["Other names you would type, separated by commas"].split(/[,;\n]/).map(clean).filter(Boolean),
      };
    }),
  };
}

/** A row is applied only if it still reads as it did on the sheet the reviewer saw. */
export function planReview(sheet: ReviewSheet, current: KbRecommendation[]): Plan {
  const plan: Plan = { approve: [], reject: [], terms: [], undecided: 0, skipped: [] };
  const byId = new Map(current.map((r) => [r.id, r]));
  const seen = new Set<string>();
  for (const row of sheet.meds) {
    const label = `${row.medicine} (${row.condition})`;
    if (!row.decision) { plan.undecided += 1; continue; }
    if (!row.id) { plan.skipped.push(`${label}: added by hand. Add it with "Add a row".`); continue; }
    const now = byId.get(row.id);
    if (!now) { plan.skipped.push(`${label}: not found.`); continue; }
    if (seen.has(row.id)) { plan.skipped.push(`${label}: listed twice.`); continue; }
    seen.add(row.id);
    if (row.decision === "reject") { plan.reject.push(now); continue; }
    const condition = now.kb_conditions?.label;
    if (!now.is_active) { plan.skipped.push(`${label}: no longer in the latest release.`); continue; }
    if (!same(now.medicine, row.medicine) || !same(condition, row.condition)
      || !same(now.formulations, row.forms) || !same(now.restrictions, row.limits)) {
      plan.skipped.push(`${label}: changed since the sheet was made. Review it again.`); continue;
    }
    if (!SCHEDULES.includes(row.schedule)) { plan.skipped.push(`${label}: no India schedule chosen.`); continue; }
    if (sheet.names.some((n) => n.keep === "no" && same(n.condition, row.condition))) {
      plan.skipped.push(`${label}: the condition is marked "No".`); continue;
    }
    plan.approve.push({ current: now, schedule: row.schedule });
  }
  for (const n of sheet.names) {
    if (n.keep !== "yes") continue;
    const row = plan.approve.find((a) => same(a.current.kb_conditions?.label, n.condition));
    if (row) plan.terms.push({ conditionId: row.current.condition_id, condition: n.condition, names: [n.condition, ...n.names] });
  }
  return plan;
}

/** One row at a time, so one refusal never hides the rest. Running the same sheet again is safe. */
export async function applyPlan(plan: Plan, review: Review, deps: Deps, onStep?: (done: number, total: number) => void): Promise<ApplyResult> {
  const result: ApplyResult = { approved: 0, rejected: 0, names: 0, failures: [] };
  const total = plan.approve.length + plan.reject.length + plan.terms.length;
  let done = 0;
  const step = async (label: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (e) {
      result.failures.push(`${label}: ${(e as Error).message}`);
    }
    onStep?.((done += 1), total);
  };
  const { reviewer: _reviewer, registration: _registration, date: _on } = review;

  for (const { current, schedule } of plan.approve) {
    await step(`${current.medicine} (${current.kb_conditions?.label})`, async () => {
      let { version, reviewed_on: approved, enabled } = current;
      if (current.reviewer_schedule !== schedule) {
        // Saving a different schedule clears any approval, switches the row off and moves it one version on.
        await deps.rpc("kb_save_recommendation", { _id: current.id, _patch: { reviewer_schedule: schedule } });
        version += 1;
        approved = null;
        enabled = false;
      }
      if (!approved) await deps.rpc("kb_approve_recommendation", { _id: current.id, _reviewer, _registration, _on, _version: version });
      if (review.enable && !enabled) await deps.rpc("kb_set_recommendation_enabled", { _id: current.id, _enabled: true });
      result.approved += 1;
    });
  }
  for (const row of plan.reject) {
    await step(`${row.medicine} (${row.kb_conditions?.label})`, async () => {
      // Clearing the checked schedule withdraws an earlier approval, so a rejected row cannot just be switched on.
      if (row.reviewed_on) await deps.rpc("kb_save_recommendation", { _id: row.id, _patch: { reviewer_schedule: "unchecked" } });
      result.rejected += 1;
    });
  }
  for (const term of plan.terms) {
    await step(`Names for ${term.condition}`, async () => {
      const existing = await deps.listTerms(term.conditionId);
      for (const name of term.names) {
        try {
          const found = existing.find((t) => same(t.term, name));
          const id = found?.id ?? await deps.rpc("kb_add_term", {
            _condition_id: term.conditionId, _term: name, _lang: /[\u0900-\u097f]/.test(name) ? "hi" : "en",
          }) as string;
          if (!found?.reviewed_on) await deps.rpc("kb_approve_term", { _id: id, _reviewer, _on });
          if (review.enable && !found?.enabled) await deps.rpc("kb_set_term_enabled", { _id: id, _enabled: true });
          result.names += 1;
        } catch (e) {
          result.failures.push(`Name "${name}" for ${term.condition}: ${(e as Error).message}`);
        }
      }
    });
  }
  return result;
}
