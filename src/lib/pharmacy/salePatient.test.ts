import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const chain = {
  select: vi.fn(), eq: vi.fn(), or: vi.fn(), order: vi.fn(), limit: vi.fn(),
};
const result = { data: [] as unknown[], error: null as null | { message: string } };
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => chain } }));
const fetchMode = vi.fn();
vi.mock("@/lib/pharmacyCompliance", () => ({ fetchDispensingMode: (...a: unknown[]) => fetchMode(...a) }));

import { patientRequired, saleErrorMessage, searchClinicPatients, useDispensingMode } from "./salePatient";

beforeEach(() => {
  for (const k of Object.keys(chain) as Array<keyof typeof chain>) chain[k].mockReset().mockReturnValue(chain);
  chain.limit.mockImplementation(() => Promise.resolve(result));
  result.data = [];
  result.error = null;
  fetchMode.mockReset();
});

describe("saleErrorMessage", () => {
  it("maps the two dispensary refusals and ignores anything else", () => {
    expect(saleErrorMessage(new Error("PATIENT_REQUIRED"))).toMatch(/choose the patient/i);
    expect(saleErrorMessage(new Error("P0001: PATIENT_NOT_IN_CLINIC"))).toMatch(/does not belong to this clinic/i);
    expect(saleErrorMessage(new Error("OUT_OF_STOCK"))).toBeNull();
    expect(saleErrorMessage(undefined)).toBeNull();
  });
});

describe("patientRequired", () => {
  it("only binds for a confirmed doctor dispensary", () => {
    expect(patientRequired("doctor_dispensary", true)).toBe(true);
    expect(patientRequired("doctor_dispensary", false)).toBe(false);
    expect(patientRequired("licensed_pharmacy", true)).toBe(false);
    expect(patientRequired(null, false)).toBe(false);
  });
});

describe("searchClinicPatients", () => {
  it("does not query for short terms", async () => {
    expect(await searchClinicPatients("c1", " a ")).toEqual([]);
    expect(chain.select).not.toHaveBeenCalled();
  });

  it("scopes to the clinic, limits to 8 and strips filter-breaking characters", async () => {
    result.data = [{ id: "p1", name: "Asha Rao", phone: "98", age: 30 }];
    const out = await searchClinicPatients("c1", "asha,(x)");
    expect(chain.eq).toHaveBeenCalledWith("doctor_id", "c1");
    expect(chain.or).toHaveBeenCalledWith("name.ilike.%asha x%,phone.ilike.%asha x%");
    expect(chain.limit).toHaveBeenCalledWith(8);
    expect(out).toEqual([{ patientId: "p1", name: "Asha Rao", phone: "98", age: 30 }]);
  });

  it("throws on a database error", async () => {
    result.error = { message: "boom" };
    await expect(searchClinicPatients("c1", "asha")).rejects.toThrow("boom");
  });
});

describe("useDispensingMode", () => {
  it("returns the confirmed mode", async () => {
    fetchMode.mockResolvedValue({ mode: "doctor_dispensary", confirmed: true });
    const { result: r } = renderHook(() => useDispensingMode("c1"));
    expect(r.current.loading).toBe(true);
    await waitFor(() => expect(r.current.loading).toBe(false));
    expect(r.current).toEqual({ mode: "doctor_dispensary", confirmed: true, loading: false });
  });

  it("falls back to unconfirmed when the setting cannot be read", async () => {
    fetchMode.mockRejectedValue(new Error("x"));
    const { result: r } = renderHook(() => useDispensingMode("c1"));
    await waitFor(() => expect(r.current.loading).toBe(false));
    expect(r.current.confirmed).toBe(false);
  });

  it("is idle without a clinic id", () => {
    const { result: r } = renderHook(() => useDispensingMode(undefined));
    expect(r.current.loading).toBe(false);
    expect(fetchMode).not.toHaveBeenCalled();
  });
});
