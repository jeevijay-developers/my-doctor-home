/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
import { fetchClinicalFlags, saveClinicalFlags } from "./patientFlags";

describe("patientFlags", () => {
  beforeEach(() => { mock.current = createTableMock(); });

  it("defaults when there is no row", async () => {
    mock.current.tables.patient_clinical_flags = { data: null };
    expect(await fetchClinicalFlags("p1")).toEqual({
      flags: { pregnancy: "unknown", lactating: false, kidney: "unknown" }, found: false,
    });
  });

  it("throws on an error instead of returning defaults", async () => {
    mock.current.tables.patient_clinical_flags = { data: null, error: { message: "x" } };
    await expect(fetchClinicalFlags("p1")).rejects.toThrow("x");
  });

  it("reads a stored row", async () => {
    mock.current.tables.patient_clinical_flags = { data: { pregnancy: "yes", lactating: true, kidney: "severe" } };
    expect(await fetchClinicalFlags("p1")).toEqual({
      flags: { pregnancy: "yes", lactating: true, kidney: "severe" }, found: true,
    });
  });

  it("sends every argument to the RPC and returns null on success", async () => {
    const err = await saveClinicalFlags("p1", { pregnancy: "no", lactating: true, kidney: "mild" });
    expect(err).toBeNull();
    expect(mock.current.client.rpc).toHaveBeenCalledWith("set_patient_clinical_flags", {
      _patient_id: "p1", _pregnancy: "no", _lactating: true, _kidney: "mild",
    });
  });

  it("returns a message on failure", async () => {
    mock.current.rpcs.set_patient_clinical_flags = () => ({ data: null, error: { message: "FORBIDDEN" } });
    expect(await saveClinicalFlags("p1", { pregnancy: "no", lactating: false, kidney: "normal" })).toMatch(/permission/);
    mock.current.rpcs.set_patient_clinical_flags = () => ({ data: null, error: { message: "boom" } });
    expect(await saveClinicalFlags("p1", { pregnancy: "no", lactating: false, kidney: "normal" })).toMatch(/Could not save/);
  });
});
