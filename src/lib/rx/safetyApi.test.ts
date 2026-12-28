import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));

import {
  CHECK_TIMEOUT_MS, alertKeys, buildSafetyRecord, carryAlerts, checkSafety, dailyDoseKnown, mergeAlerts, type SafetyAlert,
} from "./safetyApi";

const line = (name: string, extra: Partial<MedicineItem> = {}): MedicineItem =>
  ({ name, strength: "500 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after", ...extra });
const alert = (over: Partial<SafetyAlert> = {}): SafetyAlert =>
  ({ tier: "block", code: "ALLERGY_DIRECT", line: 0, message: "Patient has a recorded allergy to Penicillin (severe)", source: "patient record", ...over });
const checked = { rules: 3, kinds: ["allergy", "schedule"], version: 7 };

beforeEach(() => { m.rpc.mockReset(); });

describe("checkSafety", () => {
  const input = { clinicId: "c1", patientId: "p1", medicines: [line("Amoxil")], consultMode: "video" as const };

  it("sends the lines in the saved shape and returns the answer", async () => {
    m.rpc.mockResolvedValue({ data: { ok: true, checked, alerts: [alert({ rule_id: "r1" })] }, error: null });
    expect(await checkSafety(input)).toEqual({ ok: true, checked, alerts: [alert({ rule_id: "r1" })] });
    expect(m.rpc).toHaveBeenCalledWith("check_prescription_safety", {
      _doctor_id: "c1", _patient_id: "p1", _medicines: input.medicines, _consult_mode: "video",
    });
  });

  it("sends a missing patient and consult mode as null, never as an empty text", async () => {
    m.rpc.mockResolvedValue({ data: { ok: true, checked, alerts: [] }, error: null });
    await checkSafety({ ...input, patientId: "", consultMode: "" });
    expect(m.rpc.mock.calls[0][1]).toMatchObject({ _patient_id: null, _consult_mode: null });
  });

  it.each([
    ["a refusal", { data: { ok: false, error: "FEATURE_OFF" }, error: null }, "FEATURE_OFF"],
    ["a database error", { data: null, error: { message: "timeout" } }, "timeout"],
    ["an empty answer", { data: null, error: null }, "BAD_ANSWER"],
    ["an answer without counts", { data: { ok: true, alerts: [] }, error: null }, "BAD_ANSWER"],
    ["an alert it cannot read", { data: { ok: true, checked, alerts: [{ tier: "block" }] }, error: null }, "BAD_ANSWER"],
  ])("answers ok:false for %s", async (_n, answer, error) => {
    m.rpc.mockResolvedValue(answer);
    expect(await checkSafety(input)).toEqual({ ok: false, error });
  });

  it("never throws", async () => {
    m.rpc.mockRejectedValue(new Error("offline"));
    expect(await checkSafety(input)).toEqual({ ok: false, error: "offline" });
    m.rpc.mockImplementation(() => { throw new Error("broken"); });
    expect(await checkSafety(input)).toEqual({ ok: false, error: "broken" });
  });

  describe("with a connection that never answers", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    it("gives up after a while", async () => {
      m.rpc.mockReturnValue(new Promise(() => {}));
      const answer = checkSafety(input);
      await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
      expect(await answer).toEqual({ ok: false, error: "TIMEOUT" });
    });
  });
});

describe("mergeAlerts", () => {
  it("keeps one alert per code, line and message", () => {
    const other = alert({ line: 1 });
    expect(mergeAlerts([alert(), other], [alert({ source: "elsewhere" })])).toEqual([alert(), other]);
  });
});

describe("carryAlerts", () => {
  const known = (alerts: SafetyAlert[], lines = [line("Amoxil"), line("Pan")]) => ({ patientId: "p1", consultMode: "", lines, alerts });

  it("follows the medicine when an earlier row is removed", () => {
    expect(carryAlerts(known([alert({ line: 1 })]), "p1", "", [line("Pan")])).toEqual([alert({ line: 0 })]);
  });

  it("drops the alert with its medicine, and everything for another patient", () => {
    expect(carryAlerts(known([alert()]), "p1", "", [line("Pan")])).toEqual([]);
    expect(carryAlerts(known([alert()]), "p2", "", [line("Amoxil"), line("Pan")])).toEqual([]);
    expect(carryAlerts(null, "p1", "", [line("Pan")])).toEqual([]);
  });

  it("keeps an allergy or an interaction when only the dose changes, but not an alert that depends on the dose", () => {
    const lines = [line("Amoxil", { durationDays: 9 }), line("Pan")];
    const all = known([alert(), alert({ code: "DOSE_LIMIT" }), alert({ code: "INTERACTION" })]);
    expect(carryAlerts(all, "p1", "", lines).map((a) => a.code)).toEqual(["ALLERGY_DIRECT", "INTERACTION"]);
    // Adding a medicine takes nothing away.
    expect(carryAlerts(all, "p1", "", [...all.lines, line("New")])).toHaveLength(3);
  });

  describe.each(["INTERACTION", "BANNED_COMBO"])("%s", (code) => {
    // One alert on each medicine of the rule, as the server answers; the third line has nothing to do with it.
    const from = [line("Warfarin", { generic: "Warfarin", drug_id: "d1" }), line("Aspirin"), line("Pan")];
    const pair = [alert({ code, rule_id: "r1" }), alert({ code, rule_id: "r1", line: 1 })];
    const carried = (lines: MedicineItem[], alerts = pair) => carryAlerts(known(alerts, from), "p1", "", lines);

    it("stays while its medicines do, whatever happens to their dose, their order or another line", () => {
      expect(carried([line("Warfarin", { strength: "5 mg", durationDays: 7, instruction: "At night" }), from[1], from[2]])).toEqual(pair);
      expect(carried([from[0], from[1], line("Pan", { durationDays: 9 }), line("New")])).toEqual(pair);
      expect(carried([from[0], from[1]])).toEqual(pair);
      expect(carried([from[1], from[0]]).map((a) => a.line)).toEqual([1, 0]);
    });

    it("goes when one of its medicines is removed or replaced", () => {
      expect(carried([from[0], from[2]])).toEqual([]);
      expect(carried([from[0], line("Dolo"), from[2]])).toEqual([]);
    });

    it("does not go with a medicine of another rule", () => {
      const other = [alert({ code, rule_id: "r2", line: 1 }), alert({ code, rule_id: "r2", line: 2 })];
      expect(carried([from[0], from[1]], [...pair, ...other])).toEqual(pair);
    });
  });

  it.each(["ALLERGY_DIRECT", "ALLERGY_CLASS", "PREGNANCY", "KIDNEY", "ELDERLY"])("keeps %s when the strength is edited, which also clears the drug link", (code) => {
    const linked = [line("Amoxil", { generic: "Amoxicillin", drug_id: "d1" }), line("Pan")];
    expect(carryAlerts(known([alert({ code })], linked), "p1", "", [line("Amoxil", { strength: "250 mg" }), line("Pan")])).toEqual([alert({ code })]);
  });

  it("keeps an allergy when the name changes but the drug or its generic is the same", () => {
    const from = [line("Amoxil", { generic: "Amoxicillin", drug_id: "d1" })];
    expect(carryAlerts(known([alert()], from), "p1", "", [line("Mox", { drug_id: "d1" })])).toEqual([alert()]);
    expect(carryAlerts(known([alert()], from), "p1", "", [line("Mox", { generic: "amoxicillin" })])).toEqual([alert()]);
    expect(carryAlerts(known([alert()], from), "p1", "", [line("Pan", { generic: "Pantoprazole", drug_id: "d2" })])).toEqual([]);
  });

  it("keeps a schedule alert only for the same strength", () => {
    expect(carryAlerts(known([alert({ code: "SCHEDULE_POLICY" })]), "p1", "", [line("Amoxil", { strength: "250 mg" }), line("Pan")])).toEqual([]);
  });

  it("keeps two strengths of one medicine apart when a row is removed", () => {
    const two = [line("Amoxil"), line("Amoxil", { strength: "250 mg" })];
    const both = known([alert({ message: "first" }), alert({ line: 1, message: "second" })], two);
    expect(carryAlerts(both, "p1", "", [two[1]])).toEqual([alert({ message: "second" })]);
  });

  it("drops a schedule alert when the consult mode changes", () => {
    const all = known([alert(), alert({ code: "SCHEDULE_POLICY" })]);
    expect(carryAlerts(all, "p1", "video", all.lines).map((a) => a.code)).toEqual(["ALLERGY_DIRECT"]);
  });
});

// The same cases as erx_line_daily_mg() in supabase/tests/erx/12_rules_clinical.sql.
describe("dailyDoseKnown", () => {
  const once = { morning: 1, evening: 0 } as const;
  const step = { days: 3, morning: 1, afternoon: 0, evening: 1 } as const;
  const none = { morning: 0, evening: 0 } as const;

  it.each<[string, Partial<MedicineItem>]>([
    ["mg", { strength: "500 mg" }],
    ["g", { strength: "1 g" }],
    ["gm without a space", { strength: "1.5GM" }],
    ["mcg", { strength: "250 mcg" }],
    ["a micro sign", { strength: "250 \u00b5g" }],
    ["an amount in tablets", { ...once, dose_amount: 2, unit: "tablet" }],
    ["a unit without an amount", { ...once, unit: "ml" }],
    ["every N hours", { ...none, every_hours: 8 }],
    ["when needed, with a maximum", { ...none, sos: true, max_per_day: 3 }],
    ["one time now", { ...none, stat: true }],
    ["a taper", { ...none, taper: [step, { ...step, dose_amount: 0.5 }] }],
  ])("is known for %s", (_n, extra) => { expect(dailyDoseKnown(line("X", extra))).toBe(true); });

  it.each<[string, Partial<MedicineItem>]>([
    ["no strength", { strength: "" }],
    ["a strength per volume", { strength: "125 mg/5 ml" }],
    ["two ingredients", { strength: "500 mg + 125 mg" }],
    ["a percentage", { strength: "1%" }],
    ["international units", { strength: "60000 IU" }],
    ["an amount in ml", { dose_amount: 5, unit: "ml" }],
    ["an amount in drops", { dose_amount: 2, unit: "drops" }],
    ["an amount in units", { dose_amount: 10, unit: "units" }],
    ["an amount in grams", { dose_amount: 1, unit: "g" }],
    ["no time of the day", none],
    ["when needed, without a maximum", { ...none, sos: true }],
    ["a taper measured in ml", { ...none, unit: "ml", taper: [step, { ...step, dose_amount: 5 }] }],
  ])("is not known for %s", (_n, extra) => { expect(dailyDoseKnown(line("X", extra))).toBe(false); });
});

describe("alertKeys", () => {
  it("names the medicine, not its position", () => {
    const [, second] = alertKeys([alert(), alert({ line: 1 })], [line("Amoxil"), line("Augmentin")]);
    expect(alertKeys([alert({ line: 0 })], [line("Augmentin")])).toEqual([second]);
  });
  it("keeps a key on its own strength when another row of the same name is removed", () => {
    const rows = [line("Amoxil", { strength: "250 mg" }), line("Amoxil")];
    const [first, second] = alertKeys([alert(), alert({ line: 1 })], rows);
    expect(alertKeys([alert()], [rows[1]])).toEqual([second]);
    expect(alertKeys([alert()], [rows[1]])).not.toEqual([first]);
  });
  it("gives no old key to a row that read the same as a removed one", () => {
    const before = alertKeys([alert(), alert({ line: 1 })], [line("Amoxil"), line("Amoxil", { durationDays: 9 })]);
    expect(before).not.toContain(alertKeys([alert()], [line("Amoxil", { durationDays: 9 })])[0]);
  });
  it("tells two rows of the same medicine apart", () => {
    expect(new Set(alertKeys([alert(), alert({ line: 1 })], [line("Amoxil"), line("Amoxil")])).size).toBe(2);
  });
});

describe("buildSafetyRecord", () => {
  // As the column's CHECK measures it: jsonb prints a space after every colon and comma.
  const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 1)).length;
  const override = (l: number, reason = "Tolerated before") => ({ code: "ALLERGY_DIRECT", line: l, reason, at: "2026-12-26T00:00:00.000Z" });

  it("stores what was checked, the alerts and the reasons", () => {
    expect(buildSafetyRecord(checked, [alert()], [override(0)])).toEqual({ checked, alerts: [alert()], overrides: [override(0)] });
  });

  it("stays under the column's limit by leaving out the least serious alerts first, and says how many", () => {
    const notes = Array.from({ length: 80 }, (_, i) => alert({ tier: "info", code: "ELDERLY", line: i, message: "x".repeat(300) }));
    const r = buildSafetyRecord(checked, [alert(), ...notes], [override(0)]);
    expect(size(r)).toBeLessThan(16384);
    expect(r.alerts[0]).toEqual(alert());
    expect(r.overrides).toEqual([override(0)]);
    expect(r.omitted).toBe(81 - r.alerts.length);
  });

  it("stays under the limit even with many long reasons in a non-Latin script", () => {
    const blocks = Array.from({ length: 50 }, (_, i) => alert({ line: i, message: "अ".repeat(400) }));
    const r = buildSafetyRecord(checked, blocks, blocks.map((_, i) => override(i, "अ".repeat(300))));
    expect(size(r)).toBeLessThan(16384);
    expect(r.overrides.length).toBeGreaterThan(0);
  });
});
