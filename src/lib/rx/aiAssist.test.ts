/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableMock } from "@/test/tableMock";
import { emptyMedicineItem, type MedicineItem } from "@/lib/prescriptionMedicines";
import { draftInstructions, fetchAiAccess, fetchAiClinicSwitch, linesForAssist } from "./aiAssist";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));

const line = (patch: Partial<MedicineItem>): MedicineItem => ({ ...emptyMedicineItem(), name: "Dolo", strength: "650 mg", ...patch });
const httpError = (status: number, body: unknown) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });

beforeEach(() => { mock.current = createTableMock(); });

describe("linesForAssist", () => {
  it("returns only name, dose, frequency, duration and instruction, whatever else the line carries", () => {
    const rich = {
      ...line({ morning: 1, evening: 1, durationDays: 5, food: "before", dose_amount: 2, unit: "tablet", instruction: " With water " }),
      drug_id: "11111111-1111-4111-8111-111111111111", generic: "Paracetamol",
      patient_name: "Asha", patient_id: "p1", diagnosis: "Fever",
    } as MedicineItem;
    const out = linesForAssist([rich]);
    expect(out).toEqual([{
      name: "Dolo 650 mg", dose: "2 tablets", frequency: "Morning, Evening/Night  ·  Before Food",
      duration: "5 days", instruction: "With water",
    }]);
    expect(JSON.stringify(out)).not.toMatch(/Paracetamol|Asha|Fever|p1|1111/);
  });

  it("omits what a line does not have and skips unnamed lines", () => {
    expect(linesForAssist([line({ name: " " }), line({ strength: "", stat: true })]))
      .toEqual([{ name: "Dolo", frequency: "One time, now (stat)  ·  After Food" }]);
  });

  it("does not repeat a strength already in the name", () => {
    expect(linesForAssist([line({ name: "Dolo 650 mg" })])[0].name).toBe("Dolo 650 mg");
  });

  it("keeps the amount of every tapering step", () => {
    const [out] = linesForAssist([line({
      unit: "tablet",
      taper: [
        { days: 5, morning: 1, afternoon: 0, evening: 0, dose_amount: 4 },
        { days: 3, morning: 1, afternoon: 0, evening: 0, dose_amount: 1 },
      ],
    })]);
    expect(out.frequency).toBe("4 tablets Morning for 5 days, then 1 tablet Morning for 3 days  ·  After Food");
    expect(out.dose).toBeUndefined();
    expect(out.duration).toBeUndefined();
  });

  it("keeps food, route and the daily maximum for other kinds of dose", () => {
    expect(linesForAssist([line({ every_hours: 12, food: "before", durationDays: 3, route: "oral" })])[0])
      .toMatchObject({ frequency: "By mouth  ·  Every 12 hours  ·  Before Food", duration: "3 days" });
    expect(linesForAssist([line({ sos: true, max_per_day: 3 })])[0].frequency)
      .toBe("When needed (SOS), max 3 doses a day  ·  After Food");
  });
});

describe("fetchAiAccess", () => {
  it("asks for the caller's own clinic and is true only for true", async () => {
    mock.current.rpcs.clinic_erx_ai_enabled = () => true;
    await expect(fetchAiAccess()).resolves.toBe(true);
    expect(mock.current.rpc).toHaveBeenCalledWith("clinic_erx_ai_enabled", { _doctor_id: null });
    mock.current.rpcs.clinic_erx_ai_enabled = () => "true";
    await expect(fetchAiAccess()).resolves.toBe(false);
  });

  it("is false on any error", async () => {
    mock.current.rpcs.clinic_erx_ai_enabled = () => ({ data: true, error: { message: "x" } });
    await expect(fetchAiAccess()).resolves.toBe(false);
    mock.current.rpcs.clinic_erx_ai_enabled = () => { throw new Error("down"); };
    await expect(fetchAiAccess()).resolves.toBe(false);
  });
});

describe("fetchAiClinicSwitch", () => {
  it("reads enabled of the caller's clinic row", async () => {
    mock.current.tables.erx_ai_clinic_settings = { data: [{ enabled: true }], error: null };
    await expect(fetchAiClinicSwitch("doc-1")).resolves.toBe(true);
    const [q] = mock.current.opsOf("erx_ai_clinic_settings");
    expect(mock.current.hasOp(q, "select", "enabled")).toBe(true);
    expect(mock.current.hasOp(q, "eq", "doctor_id", "doc-1")).toBe(true);
    mock.current.tables.erx_ai_clinic_settings = { data: [{ enabled: false }], error: null };
    await expect(fetchAiClinicSwitch("doc-1")).resolves.toBe(false);
  });

  it("is false when there is no row", async () => {
    mock.current.tables.erx_ai_clinic_settings = { data: [], error: null };
    await expect(fetchAiClinicSwitch("doc-1")).resolves.toBe(false);
  });

  it("is null on error", async () => {
    mock.current.tables.erx_ai_clinic_settings = { data: null, error: { message: "x" } };
    await expect(fetchAiClinicSwitch("doc-1")).resolves.toBeNull();
    mock.current.tables.erx_ai_clinic_settings = () => { throw new Error("down"); };
    await expect(fetchAiClinicSwitch("doc-1")).resolves.toBeNull();
  });
});

describe("draftInstructions", () => {
  const lines = [{ name: "Dolo 650 mg" }];

  it("sends the language and the lines and returns the text", async () => {
    mock.current.invoke.mockResolvedValue({ data: { text: "- Take Dolo" }, error: null });
    await expect(draftInstructions(lines, "hi")).resolves.toEqual({ ok: true, text: "- Take Dolo" });
    expect(mock.current.invoke).toHaveBeenCalledWith("erx-ai-assist", { body: { language: "hi", lines } });
  });

  it.each([
    [403, { code: "AI_OFF", error: "off" }, /switched off/i],
    [429, { error: "Too many requests" }, /limit/i],
    [400, { code: "IDENTIFYING_TEXT", error: "The instruction of medicine 1 looks like it has patient details." }, /patient details/],
    [401, { error: "Not authenticated" }, /sign in/i],
    [502, { error: "upstream" }, /could not write a draft/i],
  ])("maps a %s answer to a clear message", async (status, body, message) => {
    mock.current.invoke.mockResolvedValue(httpError(status, body));
    const out = await draftInstructions(lines, "en");
    expect(out).toEqual({ ok: false, message: expect.stringMatching(message) });
  });

  it("fails clearly when the call throws or returns no text", async () => {
    mock.current.invoke.mockRejectedValueOnce(new Error("offline"));
    await expect(draftInstructions(lines, "en")).resolves.toMatchObject({ ok: false });
    mock.current.invoke.mockResolvedValue({ data: {}, error: null });
    await expect(draftInstructions(lines, "en")).resolves.toMatchObject({ ok: false });
  });
});
