import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useErxAccess } from "./useErxAccess";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  profile: { id: "doc-1" } as { id: string } | null,
  feature: true,
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));
vi.mock("./useProfile", () => ({ useProfile: () => ({ profile: m.profile }) }));
vi.mock("./useFeatureAccess", () => ({
  useFeatureAccess: () => ({ hasFeature: () => m.feature, loading: false }),
}));

describe("useErxAccess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.profile = { id: "doc-1" };
    m.feature = true;
  });

  it("is true when the feature and clinic_erx_enabled are both true", async () => {
    m.rpc.mockResolvedValue({ data: true, error: null });
    const { result } = renderHook(() => useErxAccess());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(true);
    expect(m.rpc).toHaveBeenCalledWith("clinic_erx_enabled", { _doctor_id: "doc-1" });
  });

  it("is false when the RPC says false", async () => {
    m.rpc.mockResolvedValue({ data: false, error: null });
    const { result } = renderHook(() => useErxAccess());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
  });

  it("is false when the feature is off even if the RPC says true", async () => {
    m.feature = false;
    m.rpc.mockResolvedValue({ data: true, error: null });
    const { result } = renderHook(() => useErxAccess());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
  });

  it("is false on an RPC error", async () => {
    m.rpc.mockResolvedValue({ data: true, error: { message: "boom" } });
    const { result } = renderHook(() => useErxAccess());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
  });

  it("never throws when the RPC rejects", async () => {
    m.rpc.mockRejectedValue(new Error("network"));
    const { result } = renderHook(() => useErxAccess());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
  });

  it("is false without a profile and does not call the RPC", async () => {
    m.profile = null;
    const { result } = renderHook(() => useErxAccess());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.enabled).toBe(false);
    expect(m.rpc).not.toHaveBeenCalled();
  });
});
