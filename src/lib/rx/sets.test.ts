/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableMock } from "@/test/tableMock";
import { emptyMedicineFormItem, type MedicineFormItem } from "@/components/admin/prescriptions/rxShared";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));

import {
  addFavoriteToForm, applySetToForm, buildSetPayload, bumpUse, deleteFavorite, deleteSet, listFavorites, listSets,
  hasFavoriteLine, parseTags, saveFavorite, saveSet, setPayloadProblem,
} from "./sets";

const line = (o: Partial<MedicineItem> = {}): MedicineItem => ({
  name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after", ...o,
});
const row = (o: Partial<MedicineFormItem> = {}): MedicineFormItem => ({
  ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg", morning: true, durationDays: "5", saved: true, ...o,
});
const fields = { advice: "", diet_advice: "", lifestyle_advice: "", follow_up_date: "" };
const cur = (o: Record<string, unknown> = {}) => ({ medicines: [] as MedicineFormItem[], date: "2026-12-24", ...fields, ...o });

describe("applySetToForm", () => {
  it("appends medicines and drops the blank row the editor keeps open", () => {
    const r = applySetToForm({ payload: { medicines: [line()] } }, cur({ medicines: [emptyMedicineFormItem()] }));
    expect(r.medicines).toHaveLength(1);
    expect(r.medicines[0]).toMatchObject({ name: "Dolo", saved: false });
    expect(r.added).toBe(1);
  });

  it("does not add a medicine twice (same name and strength, any case or spacing)", () => {
    const r = applySetToForm({ payload: { medicines: [line({ name: "DOLO ", strength: "650  mg" }), line({ name: "Pan", strength: "40 mg" })] } },
      cur({ medicines: [row()] }));
    expect(r.medicines.map((m) => m.name.trim())).toEqual(["Dolo", "Pan"]);
    expect(r.skipped).toBe(1);
  });

  it("does not add a medicine with the same drug id, and a different strength with another id is added", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";
    const r = applySetToForm({ payload: { medicines: [line({ name: "Crocin", strength: "650", drug_id: id }), line({ name: "Dolo", strength: "500 mg", drug_id: id2 })] } },
      cur({ medicines: [row({ drug_id: id })] }));
    expect(r.medicines.map((m) => m.drug_id)).toEqual([id, id2]);
  });

  it("de-duplicates inside the set itself", () => {
    const r = applySetToForm({ payload: { medicines: [line(), line()] } }, cur());
    expect(r.medicines).toHaveLength(1);
  });

  it("leaves the list untouched when nothing is new", () => {
    const medicines = [row(), emptyMedicineFormItem()];
    const r = applySetToForm({ payload: { medicines: [line()] } }, cur({ medicines }));
    expect(r.medicines).toBe(medicines);
  });

  it("fills only empty advice fields and the follow-up date", () => {
    const r = applySetToForm(
      { payload: { medicines: [], advice: "Rest", diet_advice: "Light food", lifestyle_advice: "Walk", follow_up_days: 7 } },
      cur({ advice: "Typed by the doctor", lifestyle_advice: "  " }),
    );
    expect(r.fields).toEqual({ diet_advice: "Light food", lifestyle_advice: "Walk", follow_up_date: "2026-12-31" });
  });

  it("never replaces a follow-up date already chosen", () => {
    const r = applySetToForm({ payload: { medicines: [], follow_up_days: 7 } }, cur({ follow_up_date: "2027-01-10" }));
    expect(r.fields).toEqual({});
  });
});

describe("addFavoriteToForm", () => {
  it("adds the line unsaved and refuses a duplicate", () => {
    const first = addFavoriteToForm(line(), [emptyMedicineFormItem()]);
    expect(first.added).toBe(1);
    expect(first.medicines[0].saved).toBe(false);
    expect(addFavoriteToForm(line(), first.medicines).added).toBe(0);
  });
});

describe("buildSetPayload and parseTags", () => {
  it("keeps touched medicines, typed advice and the follow-up as days", () => {
    const p = buildSetPayload([row(), emptyMedicineFormItem()], { ...fields, date: "2026-12-24", advice: " Rest ", follow_up_date: "2026-12-31" });
    expect(p.medicines).toHaveLength(1);
    expect(p).toMatchObject({ advice: "Rest", follow_up_days: 7 });
    expect("diet_advice" in p).toBe(false);
  });

  it("drops a follow-up in the past or beyond a year", () => {
    expect(buildSetPayload([row()], { ...fields, date: "2026-12-24", follow_up_date: "2026-12-20" }).follow_up_days).toBeUndefined();
    expect(buildSetPayload([row()], { ...fields, date: "2026-12-24", follow_up_date: "2028-12-24" }).follow_up_days).toBeUndefined();
  });

  it("normalises tags", () => {
    expect(parseTags(" Fever, viral  FEVER,a, fever\nCough ")).toEqual(["fever", "viral fever", "cough"]);
    expect(parseTags(Array.from({ length: 15 }, (_, i) => `tag ${i}`).join(","))).toHaveLength(10);
  });
});

describe("wrappers", () => {
  beforeEach(() => { mock.current = createTableMock(); });
  const ops = (t: string) => mock.current.opsOf(t).flatMap((q: any) => q.ops);

  it("lists rows of the clinic and drops unreadable ones", async () => {
    mock.current.tables.rx_favorites = { data: [{ id: "f1", practitioner_id: null, label: "Dolo", line: line(), use_count: 2 }, { id: "f2", line: {} }], error: null };
    mock.current.tables.rx_sets = { data: [{ id: "s1", name: "Fever", diagnosis_tags: ["fever"], payload: { medicines: [line()], advice: "Rest" }, use_count: 1 }], error: null };
    const favs = await listFavorites("doc-1");
    expect(favs.map((f) => f.id)).toEqual(["f1"]);
    expect(ops("rx_favorites")).toContainEqual(["eq", "doctor_id", "doc-1"]);
    const sets = await listSets("doc-1");
    expect(sets[0]).toMatchObject({ id: "s1", diagnosis_tags: ["fever"], payload: { advice: "Rest" } });
  });

  it("a failed load is an empty list", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mock.current.tables.rx_sets = { data: null, error: { message: "relation missing" } };
    expect(await listSets("doc-1")).toEqual([]);
  });

  it("saveFavorite sends the clinic, an explicit practitioner and the line", async () => {
    expect(await saveFavorite("doc-1", line(), " My Dolo ", null)).toBeNull();
    expect(ops("rx_favorites")).toContainEqual(["insert", { doctor_id: "doc-1", practitioner_id: null, label: "My Dolo", line: line() }]);
  });

  it("saveSet sends name, tags, payload and scope", async () => {
    const payload = { medicines: [line()], advice: "Rest" };
    expect(await saveSet("doc-1", { name: " Fever ", tags: ["fever"], payload, practitionerId: "pr-1" })).toBeNull();
    expect(ops("rx_sets")).toContainEqual(["insert", { doctor_id: "doc-1", practitioner_id: "pr-1", name: "Fever", diagnosis_tags: ["fever"], payload }]);
  });

  it("explains the limits and other errors", async () => {
    mock.current.tables.rx_sets = { data: null, error: { message: "SET_LIMIT" } };
    expect(await saveSet("doc-1", { name: "x", tags: [], payload: { medicines: [] }, practitionerId: null })).toMatch(/100 sets/);
    mock.current.tables.rx_favorites = { data: null, error: { message: "boom" } };
    expect(await deleteFavorite("f1")).toBe("Could not delete the favourite.");
    expect(await deleteSet("s1")).toBe("Could not delete the set.");
    mock.current.tables.rx_sets = { data: [], error: null };
    expect(await deleteSet("s1")).toBeNull();
  });

  it("bumpUse calls the right RPC with the id", async () => {
    await bumpUse("favorite", "f1");
    await bumpUse("set", "s1");
    expect(mock.current.rpc).toHaveBeenCalledWith("bump_rx_favorite_use", { _id: "f1" });
    expect(mock.current.rpc).toHaveBeenCalledWith("bump_rx_set_use", { _id: "s1" });
  });
});

describe("limits the database enforces", () => {
  beforeEach(() => { mock.current = createTableMock(); });

  it("cuts a long favourite label to 80 characters and keeps the full name in the line", async () => {
    const long = line({ name: "A".repeat(120) });
    await saveFavorite("doc-1", long, `${long.name} 650 mg`, "pr-1");
    const op = mock.current.opsOf("rx_favorites")[0].ops.find((o: any[]) => o[0] === "insert");
    expect(op[1].label).toHaveLength(80);
    expect(op[1].line.name).toHaveLength(120);
  });

  it("names a too-long advice field and lets a field of exactly 1000 characters through", () => {
    expect(setPayloadProblem({ medicines: [], lifestyle_advice: "x".repeat(1001) })).toMatch(/Lifestyle advice is too long/);
    expect(setPayloadProblem({ medicines: [], advice: "x".repeat(1000) })).toBeNull();
  });

  it("recognises a line that is already a favourite", () => {
    const fav = { id: "f", practitioner_id: null, label: "Dolo", line: line(), use_count: 0 };
    expect(hasFavoriteLine([fav], line())).toBe(true);
    expect(hasFavoriteLine([fav], line({ strength: "500 mg" }))).toBe(false);
  });
});
