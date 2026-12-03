import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { usePharmacyLicence } from "./usePharmacyLicence";

const profile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile }) }));
const result = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => (result.current instanceof Error ? Promise.reject(result.current) : Promise.resolve(result.current)) }) }) }) },
}));

beforeEach(() => { result.current = null; });

describe("usePharmacyLicence", () => {
  it("returns trimmed numbers and null for blanks", async () => {
    result.current = { data: { pharmacy_license_number: " KA-1 ", pharmacist_registration_number: "  " }, error: null };
    const { result: r } = renderHook(() => usePharmacyLicence());
    await waitFor(() => expect(r.current.loading).toBe(false));
    expect(r.current).toEqual({ licenceNo: "KA-1", pharmacistReg: null, loading: false });
  });
  it("returns nulls on a query error", async () => {
    result.current = { data: null, error: { message: "x" } };
    const { result: r } = renderHook(() => usePharmacyLicence());
    await waitFor(() => expect(r.current.loading).toBe(false));
    expect(r.current).toEqual({ licenceNo: null, pharmacistReg: null, loading: false });
  });
  it("returns nulls when the request rejects", async () => {
    result.current = new Error("boom");
    const { result: r } = renderHook(() => usePharmacyLicence());
    await waitFor(() => expect(r.current.loading).toBe(false));
    expect(r.current.licenceNo).toBeNull();
  });
});
