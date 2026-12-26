import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  clearUsualCache, fetchRecentMedicines, fetchUsualDoses, parseUsual, untouchedPatch, useUsualDose, usualKey, usualLabel, usualPatchLabel, usualToPatch,
  type UsualDose,
} from "./usual";
import { emptyMedicineFormItem, type MedicineFormItem } from "@/components/admin/prescriptions/rxShared";

const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));

const S = "clinic-a|user-a";
const bd: UsualDose = { morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" };

describe("usualKey", () => {
  it("matches the database key: name + strength, lower case, spaces collapsed", () => {
    expect(usualKey({ name: "  Dolo ", strength: "650   MG" })).toBe("dolo 650 mg");
  });
});

describe("parseUsual", () => {
  it("reads a legacy line (times, days, food only)", () => {
    expect(parseUsual({ morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" })).toEqual(bd);
  });
  it("reads a v2 line and keeps only its valid keys", () => {
    expect(parseUsual({ morning: 0, afternoon: 0, evening: 0, durationDays: 3, food: "before", every_hours: 8, dose_amount: 1, unit: "tablet", route: "oral", bogus: 1 }))
      .toEqual({ morning: 0, afternoon: 0, evening: 0, durationDays: 3, food: "before", every_hours: 8, dose_amount: 1, unit: "tablet", route: "oral" });
  });
  it("is null for no data, no times and no kind, or an unreadable kind", () => {
    expect(parseUsual(null)).toBeNull();
    expect(parseUsual([])).toBeNull();
    expect(parseUsual({ morning: 0, afternoon: 0, evening: 0, durationDays: 5 })).toBeNull();
    expect(parseUsual({ morning: 1, every_hours: 500, durationDays: 5 })).toBeNull();
  });
  it("drops an unreadable duration instead of guessing", () => {
    expect(parseUsual({ morning: 1, durationDays: -2 })?.durationDays).toBe(0);
  });
});

describe("usualLabel", () => {
  it("reads like the prescription: times, days, food", () => {
    expect(usualLabel(bd)).toBe("Usual: 1-0-1 x 5 days, after food");
    expect(usualLabel({ ...bd, morning: 1, evening: 0, durationDays: 1, food: "before" })).toBe("Usual: 1-0-0 x 1 day, before food");
  });
  it("names every-N-hours, SOS and stat doses and the amount", () => {
    expect(usualLabel({ morning: 0, afternoon: 0, evening: 0, durationDays: 3, food: "after", every_hours: 8, dose_amount: 2, unit: "tablet" }))
      .toBe("Usual: 2 tablet, every 8 hours x 3 days, after food");
    expect(usualLabel({ morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after", sos: true, max_per_day: 3 })).toBe("Usual: SOS, max 3 a day, after food");
    expect(usualLabel({ morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after", stat: true })).toBe("Usual: one time (stat), after food");
  });
});

describe("usualToPatch", () => {
  it("maps a legacy line to form fields and nothing else", () => {
    expect(usualToPatch(bd)).toEqual({ morning: true, afternoon: false, evening: true, durationDays: "5", food: "after" });
  });
  it("maps a v2 line without writing empty keys", () => {
    const p = usualToPatch({ morning: 0, afternoon: 0, evening: 0, durationDays: 2, food: "after", sos: true, max_per_day: 4, dose_amount: 1, unit: "ml" });
    expect(p).toEqual({ food: "after", durationDays: "2", sos: true, max_per_day: "4", dose_amount: "1", unit: "ml" });
    expect(Object.values(p).every((v) => v !== undefined && v !== null)).toBe(true);
  });
});

describe("untouchedPatch", () => {
  const row = emptyMedicineFormItem();
  it("fills a blank row completely", () => {
    expect(untouchedPatch(row, bd)).toEqual({ morning: true, afternoon: false, evening: true, durationDays: "5" });
  });
  it("never overwrites a duration the doctor typed", () => {
    expect(untouchedPatch({ ...row, durationDays: "7" }, bd)).toEqual({ morning: true, afternoon: false, evening: true });
  });
  it("keeps the whole time/kind choice when any of it was touched", () => {
    expect(untouchedPatch({ ...row, afternoon: true }, bd)).toEqual({ durationDays: "5" });
    expect(untouchedPatch({ ...row, sos: true }, bd)).toEqual({ durationDays: "5" });
    expect(untouchedPatch({ ...row, every_hours: "6" }, bd)).toEqual({ durationDays: "5" });
  });
  it("leaves a row with a taper alone: no dose kind and no duration", () => {
    const taper = [{ days: "3", morning: true, afternoon: false, evening: false, dose_amount: "" }];
    expect(untouchedPatch({ ...row, taper }, bd)).toEqual({});
  });
  it("offers no duration on a one-time line", () => {
    expect(untouchedPatch({ ...row, stat: true }, bd)).toEqual({});
  });
  it("applies before food only over the default, never over a chosen value", () => {
    const before = { ...bd, food: "before" as const };
    expect(untouchedPatch(row, before).food).toBe("before");
    expect(untouchedPatch({ ...row, food: "before" }, before)).not.toHaveProperty("food");
    expect(untouchedPatch(row, bd)).not.toHaveProperty("food");
  });
  it("never overwrites a food choice made on purpose, even After Food or a time switched on and off", () => {
    const before = { ...bd, food: "before" as const };
    expect(untouchedPatch(row, before, new Set(["food"]))).not.toHaveProperty("food");
    const p = untouchedPatch(row, before, new Set(["afternoon"]));
    expect(p).not.toHaveProperty("morning");
    expect(p).toHaveProperty("durationDays");
    expect(untouchedPatch(row, bd, new Set(["durationDays"]))).not.toHaveProperty("durationDays");
  });
  it("treats amount and unit as one group", () => {
    const u: UsualDose = { ...bd, dose_amount: 2, unit: "tablet", route: "oral" };
    // a different unit already chosen: no amount, no unit, the route is still free
    expect(untouchedPatch({ ...row, unit: "ml" }, u)).toMatchObject({ route: "oral" });
    expect(untouchedPatch({ ...row, unit: "ml" }, u)).not.toHaveProperty("dose_amount");
    expect(untouchedPatch({ ...row, unit: "ml" }, u)).not.toHaveProperty("unit");
    // a typed amount without a unit keeps its meaning: no unit is added
    expect(untouchedPatch({ ...row, dose_amount: "10" }, u)).not.toHaveProperty("unit");
    expect(untouchedPatch({ ...row, dose_amount: "10" }, u)).not.toHaveProperty("dose_amount");
    // the same unit: the amount fills; the same amount: the unit fills
    expect(untouchedPatch({ ...row, unit: "tablet" }, u)).toMatchObject({ dose_amount: "2" });
    expect(untouchedPatch({ ...row, dose_amount: "2" }, u)).toMatchObject({ unit: "tablet" });
    // blank both: both
    expect(untouchedPatch(row, u)).toMatchObject({ dose_amount: "2", unit: "tablet", route: "oral" });
  });
  it("is empty once everything is filled", () => {
    expect(untouchedPatch({ ...row, ...usualToPatch(bd) }, bd)).toEqual({});
  });
});

describe("fetch wrappers", () => {
  beforeEach(() => { m.rpc.mockReset(); clearUsualCache(); });

  it("asks once for uncached keys, sends explicit null for any doctor, and caches the answer", async () => {
    m.rpc.mockResolvedValue({ data: [{ med_key: "dolo 650 mg", uses: 4, last_used: "2026-12-20", usual: { morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" } }], error: null });
    const a = await fetchUsualDoses(null, ["dolo 650 mg", "pan 40 mg"], S);
    expect(m.rpc).toHaveBeenCalledWith("get_rx_medicine_stats", { _practitioner_id: null, _keys: ["dolo 650 mg", "pan 40 mg"] });
    expect(a.get("dolo 650 mg")?.usual).toEqual(bd);
    expect(a.get("pan 40 mg")?.usual).toBeNull();
    await fetchUsualDoses(null, ["dolo 650 mg", "pan 40 mg"], S);
    expect(m.rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects on an error answer and caches nothing", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(fetchUsualDoses("pr-1", ["x 1"], S)).rejects.toThrow("boom");
    m.rpc.mockResolvedValueOnce({ data: [], error: null });
    await fetchUsualDoses("pr-1", ["x 1"], S);
    expect(m.rpc).toHaveBeenCalledTimes(2);
  });

  it("reads recent medicines and skips nameless rows", async () => {
    m.rpc.mockResolvedValue({ data: [
      { med_key: "dolo 650", name: "Dolo", strength: "650", drug_id: "d1", uses: 5, last_used: "2026-12-20", score: 7 },
      { med_key: "", name: " ", strength: "", drug_id: null, uses: 1, last_used: null, score: 1 },
    ], error: null });
    const list = await fetchRecentMedicines("pr-1", S);
    expect(m.rpc).toHaveBeenCalledWith("get_recent_medicines", { _practitioner_id: "pr-1", _limit: 12 });
    expect(list).toEqual([{ key: "dolo 650", name: "Dolo", strength: "650", drugId: "d1", uses: 5, lastUsed: "2026-12-20" }]);
  });
});

describe("cache scope", () => {
  beforeEach(() => { m.rpc.mockReset(); clearUsualCache(); });

  it("never shows one clinic's usual doses or recent medicines to another clinic", async () => {
    m.rpc.mockResolvedValue({ data: [{ med_key: "dolo 650 mg", uses: 4, last_used: null, usual: { morning: 1, afternoon: 0, evening: 1, durationDays: 5 } }], error: null });
    await fetchUsualDoses(null, ["dolo 650 mg"], "clinic-a|user-a");
    await fetchUsualDoses(null, ["dolo 650 mg"], "clinic-a|user-a");
    expect(m.rpc).toHaveBeenCalledTimes(1);
    m.rpc.mockResolvedValue({ data: [], error: null });
    const other = await fetchUsualDoses(null, ["dolo 650 mg"], "clinic-b|user-b");
    expect(m.rpc).toHaveBeenCalledTimes(2);
    expect(other.get("dolo 650 mg")?.usual).toBeNull();
    // the same clinic, another login (restricted visibility) asks again too
    await fetchUsualDoses(null, ["dolo 650 mg"], "clinic-a|user-c");
    expect(m.rpc).toHaveBeenCalledTimes(3);

    m.rpc.mockReset();
    m.rpc.mockResolvedValue({ data: [{ med_key: "dolo", name: "Dolo", strength: "650", drug_id: null, uses: 1, last_used: null }], error: null });
    expect(await fetchRecentMedicines(null, "clinic-a|user-a")).toHaveLength(1);
    m.rpc.mockResolvedValue({ data: [], error: null });
    expect(await fetchRecentMedicines(null, "clinic-b|user-b")).toHaveLength(0);
    expect(m.rpc).toHaveBeenCalledTimes(2);
  });
});

describe("useUsualDose", () => {
  beforeEach(() => { m.rpc.mockReset(); clearUsualCache(); vi.useFakeTimers(); });

  it("waits for the key to settle, asks once, and does nothing when disabled", async () => {
    m.rpc.mockResolvedValue({ data: [{ med_key: "dolo 650 mg", uses: 2, last_used: null, usual: { morning: 1, afternoon: 0, evening: 0, durationDays: 3 } }], error: null });
    const off = renderHook(() => useUsualDose(null, "dolo 650 mg", false, S));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(m.rpc).not.toHaveBeenCalled();
    expect(off.result.current).toBeUndefined();

    const { result } = renderHook(() => useUsualDose(null, "dolo 650 mg", true, S));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(m.rpc).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(result.current?.usual?.durationDays).toBe(3);
    vi.useRealTimers();
  });
});

describe("usualPatchLabel food and route", () => {
  it("does not promise after food on a Before Food row", () => {
    const beforeRow = { ...emptyMedicineFormItem(), food: "before" as const };
    expect(usualPatchLabel(bd, untouchedPatch(beforeRow, bd), "before")).toBe("Usual: 1-0-1 x 5 days");
    expect(usualPatchLabel(bd, untouchedPatch(emptyMedicineFormItem(), bd), "after")).toBe(usualLabel(bd));
  });
  it("names the unit with the amount and the route when it will be filled", () => {
    const u: UsualDose = { ...bd, dose_amount: 1, unit: "tablet", route: "oral" };
    const row: MedicineFormItem = { ...emptyMedicineFormItem(), unit: "tablet" };
    const patch = untouchedPatch(row, u);
    expect(patch).toMatchObject({ dose_amount: "1", route: "oral" });
    expect(usualPatchLabel(u, patch)).toBe("Usual: 1 tablet, 1-0-1, 5 days, oral");
    const partial = usualPatchLabel(u, { dose_amount: "1", durationDays: "5" });
    expect(partial).toContain("1 tablet");
  });
});

describe("usualPatchLabel", () => {
  it("is the full label when the whole dose is filled, and only the filled parts otherwise", () => {
    expect(usualPatchLabel(bd, usualToPatch(bd))).toBe(usualLabel(bd));
    expect(usualPatchLabel(bd, { durationDays: "5" })).toBe("Usual: 5 days");
    expect(usualPatchLabel({ ...bd, food: "before" }, { durationDays: "5", food: "before" })).toBe("Usual: 5 days, before food");
    expect(usualPatchLabel(bd, { morning: true, afternoon: false, evening: true })).toBe("Usual: 1-0-1");
  });
});
