/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableMock } from "@/test/tableMock";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));

import { describeLine, diffMedicines, fetchPreviousPrescriptions, isSameDiff } from "./previous";

const line = (o: Partial<MedicineItem> = {}): MedicineItem => ({
  name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after", ...o,
});
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("diffMedicines", () => {
  it("reports no change for identical lines, whatever the order", () => {
    const d = diffMedicines([line(), line({ name: "Pan", strength: "40 mg" })], [line({ name: "Pan", strength: "40 mg" }), line()]);
    expect(isSameDiff(d)).toBe(true);
  });

  it("finds an added and a removed medicine", () => {
    const d = diffMedicines([line(), line({ name: "Pan", strength: "40 mg" })], [line(), line({ name: "Azee", strength: "500 mg" })]);
    expect(d.added.map((m) => m.name)).toEqual(["Azee"]);
    expect(d.removed.map((m) => m.name)).toEqual(["Pan"]);
    expect(d.changed).toEqual([]);
  });

  it("finds a changed dose or duration on the same medicine", () => {
    const d = diffMedicines([line()], [line({ durationDays: 7 })]);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].before.durationDays).toBe(5);
    expect(d.changed[0].after.durationDays).toBe(7);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
  });

  it("matches by drug id even when the name was typed differently", () => {
    const d = diffMedicines([line({ drug_id: ID1 })], [line({ name: "Crocin", drug_id: ID1 })]);
    expect(d.changed).toHaveLength(1);
    expect(d.added).toEqual([]);
  });

  it("does not match two different drug ids that share a name", () => {
    const d = diffMedicines([line({ drug_id: ID1 })], [line({ drug_id: ID2 })]);
    expect(d.added).toHaveLength(1);
    expect(d.removed).toHaveLength(1);
  });

  it("matches by lower-cased name and strength without ids", () => {
    const d = diffMedicines([line()], [line({ name: " DOLO ", strength: "650  MG" })]);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
  });

  it("treats another strength as a different medicine", () => {
    const d = diffMedicines([line()], [line({ strength: "500 mg" })]);
    expect(d.added).toHaveLength(1);
    expect(d.removed).toHaveLength(1);
  });

  it("notices a line gaining an optional field such as an instruction", () => {
    const d = diffMedicines([line()], [line({ instruction: "Once a week only" })]);
    expect(d.changed).toHaveLength(1);
  });

  it("pairs two lines of one medicine with their twins", () => {
    const a = line({ morning: 1, evening: 0 });
    const b = line({ morning: 0, evening: 1 });
    expect(isSameDiff(diffMedicines([a, b], [b, a]))).toBe(true);
  });

  it("handles empty sides", () => {
    expect(diffMedicines([], [line()]).added).toHaveLength(1);
    expect(diffMedicines([line()], []).removed).toHaveLength(1);
    expect(isSameDiff(diffMedicines([], []))).toBe(true);
  });
});

describe("describeLine", () => {
  it("keeps the instruction and the generic, so a once-a-week line never reads as daily", () => {
    const daily = describeLine(line({ name: "Methotrexate", strength: "7.5 mg" }));
    const weekly = describeLine(line({ name: "Methotrexate", strength: "7.5 mg", instruction: "Once a week only", generic: "Methotrexate sodium" }));
    expect(daily).not.toContain("Once a week");
    expect(weekly).toContain("Once a week only");
    expect(weekly).toContain("Methotrexate sodium");
    expect(weekly).not.toBe(daily);
  });

  it("does not repeat a generic that is the name itself", () => {
    expect(describeLine(line({ generic: "dolo" }))).not.toContain("(");
  });
});

describe("diffMedicines - links", () => {
  it("does not call a change in drug id alone a change", () => {
    expect(isSameDiff(diffMedicines([line()], [line({ drug_id: ID1 })]))).toBe(true);
    expect(isSameDiff(diffMedicines([line({ drug_id: ID1 })], [line()]))).toBe(true);
  });
});

describe("fetchPreviousPrescriptions", () => {
  const row = (id: string, date: string, practitioner_id: string | null, o: Record<string, unknown> = {}) => ({
    id, date, diagnosis: "Fever", medicines: [line()], advice: "Rest", diet_advice: null, lifestyle_advice: null, practitioner_id, ...o,
  });
  beforeEach(() => { mock.current = createTableMock(); });

  it("returns parsed rows, newest first as the database sent them, at most the limit", async () => {
    mock.current.tables.prescriptions = { data: [1, 2, 3, 4, 5, 6, 7].map((n) => row(`r${n}`, `2026-12-0${n}`, null)) };
    const out = await fetchPreviousPrescriptions("p1", null);
    expect(out.map((r) => r.id)).toEqual(["r1", "r2", "r3", "r4", "r5"]);
    expect(out[0]).toMatchObject({ diagnosis: "Fever", advice: "Rest", diet_advice: "" });
    expect(out[0].medicines[0].name).toBe("Dolo");
    const q = mock.current.opsOf("prescriptions")[0];
    expect(mock.current.hasOp(q, "eq", "patient_id", "p1")).toBe(true);
    expect(mock.current.hasOp(q, "limit", 5)).toBe(true);
  });

  it("asks for the newest first: date descending, then created_at descending", async () => {
    mock.current.tables.prescriptions = { data: [] };
    await fetchPreviousPrescriptions("p1", null);
    const orders = mock.current.opsOf("prescriptions")[0].ops.filter((o: unknown[]) => o[0] === "order");
    expect(orders).toEqual([["order", "date", { ascending: false }], ["order", "created_at", { ascending: false }]]);
  });

  it("carries the free-text medications of an older prescription", async () => {
    mock.current.tables.prescriptions = { data: [row("old", "2020-01-01", null, { medicines: [], medications: " Tab Dolo 650 x 5 days " })] };
    const [rx] = await fetchPreviousPrescriptions("p1", null);
    expect(rx.medicines).toEqual([]);
    expect(rx.medications).toBe("Tab Dolo 650 x 5 days");
  });

  it("puts the selected doctor's prescriptions first, each group still newest first", async () => {
    mock.current.tables.prescriptions = { data: [
      row("b1", "2026-12-10", "B"), row("a1", "2026-12-09", "A"), row("b2", "2026-12-08", "B"),
    ] };
    const out = await fetchPreviousPrescriptions("p1", "A", 3);
    // Only the patient's newest three are read (a colleague's recent slip is never dropped), then A's go on top.
    expect(mock.current.hasOp(mock.current.opsOf("prescriptions")[0], "limit", 3)).toBe(true);
    expect(out.map((r) => r.id)).toEqual(["a1", "b1", "b2"]);
  });

  it("drops rows without an id and answers [] on error or without a patient", async () => {
    mock.current.tables.prescriptions = { data: [{ date: "x" }, row("ok", "2026-12-01", null)] };
    expect((await fetchPreviousPrescriptions("p1", null)).map((r) => r.id)).toEqual(["ok"]);
    mock.current.tables.prescriptions = { data: null, error: { message: "boom" } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await fetchPreviousPrescriptions("p1", null)).toEqual([]);
    expect(await fetchPreviousPrescriptions("", null)).toEqual([]);
  });
});
