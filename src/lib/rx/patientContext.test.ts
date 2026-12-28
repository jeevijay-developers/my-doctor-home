/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableMock } from "@/test/tableMock";
import { fetchPatientContext } from "./patientContext";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));

describe("fetchPatientContext", () => {
  beforeEach(() => { mock.current = createTableMock(); });

  it("returns active allergies, medicines and flags", async () => {
    mock.current.tables.patient_allergies = { data: [
      { allergy_name: "Penicillin", allergy_type: "drug", severity: "severe", reaction: "Rash", drug_id: "d1" },
      { allergy_name: " ", allergy_type: "food", severity: "mild", reaction: null, drug_id: null },
    ], error: null };
    mock.current.tables.patient_medications = { data: [{ medicine_name: "Metformin 500" }, { medicine_name: "" }], error: null };
    mock.current.tables.patient_clinical_flags = { data: { pregnancy: "yes", lactating: true, kidney: "mild" }, error: null };
    const c = await fetchPatientContext("p1");
    expect(c.ok).toBe(true);
    expect(c.allergies).toEqual([{ name: "Penicillin", type: "drug", severity: "severe", reaction: "Rash", drug_id: "d1" }]);
    expect(c.medications).toEqual([{ name: "Metformin 500" }]);
    expect(c.flags).toEqual({ pregnancy: "yes", lactating: true, kidney: "mild" });
    const q = mock.current.opsOf("patient_allergies")[0];
    expect(mock.current.hasOp(q, "is", "deleted_at", null)).toBe(true);
    expect(mock.current.hasOp(mock.current.opsOf("patient_medications")[0], "eq", "status", "active")).toBe(true);
  });

  it("answers an empty, not-ok context when a read fails", async () => {
    mock.current.tables.patient_allergies = { data: null, error: { message: "boom" } };
    const c = await fetchPatientContext("p1");
    expect(c).toMatchObject({ ok: false, allergies: [], medications: [] });
  });

  it("answers an empty context when the call throws", async () => {
    mock.current.client.from = () => { throw new Error("offline"); };
    expect((await fetchPatientContext("p1")).ok).toBe(false);
  });

  it("asks nothing without a patient", async () => {
    const c = await fetchPatientContext("");
    expect(c.ok).toBe(false);
    expect(mock.current.queries).toHaveLength(0);
  });
});
