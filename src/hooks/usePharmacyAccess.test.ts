import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { usePharmacyAccess } from "./usePharmacyAccess";

const m = vi.hoisted(() => ({
  useProfile: vi.fn(),
  useFeatureAccess: vi.fn(),
}));
vi.mock("./useProfile", () => ({ useProfile: m.useProfile }));
vi.mock("./useFeatureAccess", () => ({ useFeatureAccess: m.useFeatureAccess }));

describe("usePharmacyAccess", () => {
  it("is not visible while either source is loading", () => {
    m.useProfile.mockReturnValue({ isStaff: false, can: () => true, loading: true });
    m.useFeatureAccess.mockReturnValue({ hasFeature: () => true, loading: false });
    const { result } = renderHook(() => usePharmacyAccess());
    expect(result.current.loading).toBe(true);
    expect(result.current.visible).toBe(false);
  });

  it("a doctor (not staff) is visible whenever the plan feature is on", () => {
    m.useProfile.mockReturnValue({ isStaff: false, can: () => false, loading: false });
    m.useFeatureAccess.mockReturnValue({ hasFeature: () => true, loading: false });
    const { result } = renderHook(() => usePharmacyAccess());
    expect(result.current.visible).toBe(true);
  });

  it("staff need both the plan feature AND at least one pharmacy.* permission", () => {
    m.useProfile.mockReturnValue({ isStaff: true, can: (k: string) => k === "pharmacy.view", loading: false });
    m.useFeatureAccess.mockReturnValue({ hasFeature: () => true, loading: false });
    const { result } = renderHook(() => usePharmacyAccess());
    expect(result.current.visible).toBe(true);
    expect(result.current.hasAnyPermission).toBe(true);
  });

  it("staff with no pharmacy.* permission are not visible even if the plan has the feature", () => {
    m.useProfile.mockReturnValue({ isStaff: true, can: () => false, loading: false });
    m.useFeatureAccess.mockReturnValue({ hasFeature: () => true, loading: false });
    const { result } = renderHook(() => usePharmacyAccess());
    expect(result.current.visible).toBe(false);
  });

  it("is not visible when the plan lacks the pharmacy feature", () => {
    m.useProfile.mockReturnValue({ isStaff: true, can: () => true, loading: false });
    m.useFeatureAccess.mockReturnValue({ hasFeature: () => false, loading: false });
    const { result } = renderHook(() => usePharmacyAccess());
    expect(result.current.visible).toBe(false);
    expect(result.current.hasFeature).toBe(false);
  });
});
