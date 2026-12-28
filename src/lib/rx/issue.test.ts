import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  amendPrescription, clearErxEnabledCache, ensureErxEnabled, friendlyRxError, issueIfErxOn, issuePrescription, listVersions,
} from "./issue";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import("@/test/tableMock").createTableMock> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));

beforeEach(() => {
  mock.current = createTableMock();
  clearErxEnabledCache();
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

afterEach(() => { vi.useRealTimers(); });

describe("issuePrescription", () => {
  it("calls issue_prescription and passes the answer on", async () => {
    mock.current.rpcs.issue_prescription = () => ({ data: { issued: true, verify_code: "ABC123" }, error: null });
    expect(await issuePrescription("rx1")).toEqual({ issued: true, verify_code: "ABC123" });
    expect(mock.current.rpc.mock.calls).toEqual([["issue_prescription", { _id: "rx1" }]]);
  });

  it("reports the reason when nothing was issued", async () => {
    mock.current.rpcs.issue_prescription = () => ({ data: { issued: false, reason: "FEATURE_OFF" }, error: null });
    expect(await issuePrescription("rx1")).toEqual({ issued: false, reason: "FEATURE_OFF" });
  });

  it("never throws: error answer, rejection, synchronous throw, empty answer", async () => {
    mock.current.rpc.mockResolvedValueOnce({ data: null, error: { message: "FORBIDDEN" } });
    expect(await issuePrescription("rx1")).toEqual({ issued: false, reason: "FORBIDDEN" });
    mock.current.rpc.mockRejectedValueOnce(new Error("network"));
    expect(await issuePrescription("rx1")).toEqual({ issued: false, reason: "network" });
    mock.current.rpc.mockImplementationOnce(() => { throw new Error("sync"); });
    expect(await issuePrescription("rx1")).toEqual({ issued: false, reason: "sync" });
    mock.current.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await issuePrescription("rx1")).toEqual({ issued: false });
  });

  it("answers within 1.5 seconds even when the call never settles", async () => {
    vi.useFakeTimers();
    mock.current.rpcs.issue_prescription = () => new Promise(() => {});
    const result = issuePrescription("rx1");
    await vi.advanceTimersByTimeAsync(1500);
    expect(await result).toEqual({ issued: false, reason: "TIMEOUT" });
  });
});

describe("ensureErxEnabled", () => {
  const checks = () => mock.current.rpc.mock.calls.filter((c) => c[0] === "clinic_erx_enabled");

  it("asks clinic_erx_enabled once per clinic, also for calls made at the same time", async () => {
    mock.current.rpcs.clinic_erx_enabled = (a) => ({ data: a._doctor_id === "on", error: null });
    expect(await Promise.all([ensureErxEnabled("on"), ensureErxEnabled("on")])).toEqual([true, true]);
    expect(await ensureErxEnabled("off")).toBe(false);
    expect(await ensureErxEnabled("off")).toBe(false);
    expect(await ensureErxEnabled("on")).toBe(true);
    expect(checks().map((c) => c[1])).toEqual([{ _doctor_id: "on" }, { _doctor_id: "off" }]);
  });

  it("is false on an error, and asks again next time instead of remembering the failure", async () => {
    mock.current.rpc.mockResolvedValueOnce({ data: true, error: { message: "x" } });
    expect(await ensureErxEnabled("on")).toBe(false);
    mock.current.rpc.mockRejectedValueOnce(new Error("network"));
    expect(await ensureErxEnabled("on")).toBe(false);
    mock.current.rpcs.clinic_erx_enabled = () => ({ data: true, error: null });
    expect(await ensureErxEnabled("on")).toBe(true);
  });

  it("a check that hangs does not switch issuing off for the rest of the session", async () => {
    vi.useFakeTimers();
    mock.current.rpcs.clinic_erx_enabled = () => new Promise(() => {});
    void ensureErxEnabled("on");
    await vi.advanceTimersByTimeAsync(10_000);
    mock.current.rpcs.clinic_erx_enabled = () => ({ data: true, error: null });
    expect(await ensureErxEnabled("on")).toBe(true);
  });
});

describe("issueIfErxOn", () => {
  const calls = (fn: string) => mock.current.rpc.mock.calls.filter((c) => c[0] === fn);

  it("issues once when clinic_erx_enabled says true", async () => {
    mock.current.rpcs.clinic_erx_enabled = () => ({ data: true, error: null });
    await issueIfErxOn("doc-1", "rx1");
    expect(calls("clinic_erx_enabled")).toEqual([["clinic_erx_enabled", { _doctor_id: "doc-1" }]]);
    expect(calls("issue_prescription")).toEqual([["issue_prescription", { _id: "rx1" }]]);
  });

  it("does not issue when it is off, unknown or failing, and never throws", async () => {
    for (const answer of [{ data: false, error: null }, { data: null, error: null }, { data: true, error: { message: "x" } }]) {
      clearErxEnabledCache();
      mock.current.rpc.mockResolvedValueOnce(answer);
      await issueIfErxOn("doc-1", "rx1");
    }
    clearErxEnabledCache();
    mock.current.rpc.mockRejectedValueOnce(new Error("network"));
    await issueIfErxOn("doc-1", "rx1");
    expect(calls("issue_prescription")).toHaveLength(0);
  });

  it("asks nothing without a clinic or a saved prescription", async () => {
    await issueIfErxOn(undefined, "rx1");
    await issueIfErxOn("doc-1", "");
    expect(mock.current.rpc).not.toHaveBeenCalled();
  });
});

describe("amendPrescription", () => {
  it("sends the id, patch and reason", async () => {
    mock.current.rpcs.amend_prescription = () => ({ data: { ok: true, version: 2 }, error: null });
    expect(await amendPrescription("rx1", { advice: "Rest" }, "Dose corrected")).toEqual({ ok: true, version: 2 });
    expect(mock.current.rpc.mock.calls).toEqual([
      ["amend_prescription", { _id: "rx1", _patch: { advice: "Rest" }, _reason: "Dose corrected" }],
    ]);
  });

  it("returns the error instead of throwing", async () => {
    mock.current.rpc.mockResolvedValueOnce({ data: null, error: { message: "REASON_REQUIRED" } });
    expect(await amendPrescription("rx1", {}, "")).toEqual({ ok: false, error: "REASON_REQUIRED" });
    mock.current.rpc.mockRejectedValueOnce(new Error("network"));
    expect(await amendPrescription("rx1", {}, "")).toEqual({ ok: false, error: "network" });
  });
});

describe("listVersions", () => {
  it("reads this prescription's versions, newest first", async () => {
    const rows = [{ id: "v2", version: 2 }, { id: "v1", version: 1 }];
    mock.current.tables.prescription_versions = { data: rows, error: null };
    expect(await listVersions("rx1")).toEqual({ versions: rows });
    const [q] = mock.current.opsOf("prescription_versions");
    expect(q.ops).toContainEqual(["eq", "prescription_id", "rx1"]);
    expect(q.ops).toContainEqual(["order", "version", { ascending: false }]);
  });

  it("tells a failed load apart from an empty history", async () => {
    mock.current.tables.prescription_versions = { data: null, error: { message: "boom" } };
    expect(await listVersions("rx1")).toEqual({ versions: [], error: "boom" });
  });
});

describe("friendlyRxError", () => {
  it("maps the lock and the missing reason, also inside a longer message", () => {
    expect(friendlyRxError("RX_ISSUED_LOCKED")).toBe("This prescription was issued. Use Amend and give a reason.");
    expect(friendlyRxError("P0001: RX_ISSUED_LOCKED")).toBe("This prescription was issued. Use Amend and give a reason.");
    expect(friendlyRxError("REASON_REQUIRED")).toBe("Give a reason for the change (5 to 300 characters).");
  });

  it("answers null for anything else", () => {
    expect(friendlyRxError("duplicate key")).toBeNull();
    expect(friendlyRxError(null)).toBeNull();
  });
});
