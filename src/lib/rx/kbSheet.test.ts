import { describe, expect, it, vi } from "vitest";
import type { KbRecommendation } from "./kbAdmin";
import { applyPlan, parseReviewSheet, planReview, type Sheet } from "./kbSheet";

const MEDS = ["Condition (WHO name)", "Medicine", "Forms in the WHO list", "WHO limits", "Approve / Reject", "India schedule", "Row ID"];
const NAMES = ["Condition (WHO name)", "Keep this condition? (Yes / No)", "Other names you would type, separated by commas"];

const sheets = (meds: unknown[][], names: unknown[][] = []): Sheet[] => [
  { sheet: "Read first", data: [["Reviewer name:", "Dr Test"], ["Medical registration number:", "R1"], ["Date of review (DD/MM/YYYY):", "05/12/2026"]] },
  { sheet: "Medicines", data: [MEDS, ...meds] },
  { sheet: "Condition names", data: [NAMES, ...names] },
];
const row = (over: Partial<Record<string, unknown>> = {}) => ({
  id: "r1", condition_id: "c1", medicine: "medicine a", formulations: "Tablet", restrictions: null, is_active: true,
  enabled: false, reviewed_on: null, reviewer_schedule: "unchecked", version: 3, kb_conditions: { label: "Condition X", icd11_code: null },
  ...over,
}) as unknown as KbRecommendation;
const answer = (id: string, decision = "Approve", schedule = "H", medicine = "medicine a") =>
  ["Condition X", medicine, "Tablet", null, decision, schedule, id];

describe("review sheet", () => {
  it("reads the reviewer and the answers", () => {
    const s = parseReviewSheet(sheets([answer("r1")], [["Condition X", "Yes", "Name one, Name two"]]));
    expect(s).toMatchObject({ reviewer: "Dr Test", registration: "R1", date: "2026-12-05" });
    expect(s.meds[0]).toMatchObject({ id: "r1", decision: "approve", schedule: "h" });
    expect(s.names[0]).toEqual({ condition: "Condition X", keep: "yes", names: ["Name one", "Name two"] });
  });

  it("refuses a file that is not the review sheet", () => {
    expect(() => parseReviewSheet([{ sheet: "Sheet1", data: [] }])).toThrow(/Medicines/);
  });

  it("applies only rows that still read as the reviewer saw them", () => {
    const sheet = parseReviewSheet(sheets(
      [answer("r1"), answer("r2"), answer("r3", "Approve", ""), answer("r4", ""), answer(""), answer("r5", "Reject", "")],
      [["Condition X", "Yes", ""]],
    ));
    const plan = planReview(sheet, [row(), row({ id: "r2", formulations: "Injection" }), row({ id: "r3" }), row({ id: "r5" })]);
    expect(plan.approve.map((a) => a.current.id)).toEqual(["r1"]);
    expect(plan.reject.map((r) => r.id)).toEqual(["r5"]);
    expect(plan.undecided).toBe(1);
    expect(plan.skipped.join(" ")).toMatch(/changed since/);
    expect(plan.skipped.join(" ")).toMatch(/no India schedule/);
    expect(plan.skipped.join(" ")).toMatch(/added by hand/);
    expect(plan.terms).toEqual([{ conditionId: "c1", condition: "Condition X", names: ["Condition X"] }]);
  });

  it("skips a condition marked No", () => {
    const plan = planReview(parseReviewSheet(sheets([answer("r1")], [["Condition X", "No", "Other"]])), [row()]);
    expect(plan.approve).toEqual([]);
    expect(plan.terms).toEqual([]);
  });

  it("saves the schedule, approves the new version and leaves rows off unless asked", async () => {
    const rpc = vi.fn().mockResolvedValue("t1");
    const plan = planReview(parseReviewSheet(sheets([answer("r1")], [["Condition X", "Yes", ""]])), [row()]);
    const review = { reviewer: "Dr Test", registration: "", date: "2026-12-05", enable: false };
    const res = await applyPlan(plan, review, { rpc, listTerms: async () => [] });
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["kb_save_recommendation", "kb_approve_recommendation", "kb_add_term", "kb_approve_term"]);
    expect(rpc.mock.calls[1][1]).toMatchObject({ _id: "r1", _version: 4, _reviewer: "Dr Test" });
    expect(res).toMatchObject({ approved: 1, names: 1, failures: [] });
  });

  it("switches on when asked and reports a refusal without stopping", async () => {
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "kb_approve_recommendation" && args._id === "r1") throw new Error("refused");
      return null;
    });
    const approved = { reviewed_on: "2026-12-01", reviewer_schedule: "h" };
    const plan = planReview(parseReviewSheet(sheets([answer("r1"), answer("r2")])), [row(), row({ id: "r2", ...approved })]);
    const res = await applyPlan(plan, { reviewer: "Dr", registration: "", date: "2026-12-05", enable: true }, { rpc, listTerms: async () => [] });
    expect(res.approved).toBe(1);
    expect(res.failures).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith("kb_set_recommendation_enabled", { _id: "r2", _enabled: true });
  });

  it("withdraws an earlier approval of a rejected row", async () => {
    const rpc = vi.fn().mockResolvedValue(null);
    const plan = planReview(parseReviewSheet(sheets([answer("r1", "Reject")])), [row({ reviewed_on: "2026-12-01", enabled: true })]);
    await applyPlan(plan, { reviewer: "Dr", registration: "", date: "2026-12-05", enable: false }, { rpc, listTerms: async () => [] });
    expect(rpc).toHaveBeenCalledWith("kb_save_recommendation", { _id: "r1", _patch: { reviewer_schedule: "unchecked" } });
  });
});
