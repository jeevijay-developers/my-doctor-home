import { describe, it, expect, vi, beforeEach } from "vitest";
import { ERX_EVENT_KINDS, logErxEvent } from "./events";

const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("logErxEvent", () => {
  beforeEach(() => {
    m.rpc.mockReset();
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });

  it("calls log_erx_event once with the kind and ref, and returns nothing to wait for", () => {
    m.rpc.mockResolvedValue({ data: null, error: null });
    expect(logErxEvent("safety_alert", { prescription_id: "rx1" })).toBeUndefined();
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith("log_erx_event", { _kind: "safety_alert", _ref: { prescription_id: "rx1" } });
  });

  it("sends an empty object when there is no ref", () => {
    m.rpc.mockResolvedValue({ data: null, error: null });
    logErxEvent("suggestion_shown");
    expect(m.rpc).toHaveBeenCalledWith("log_erx_event", { _kind: "suggestion_shown", _ref: {} });
  });

  it("swallows an error answer, a rejection and a synchronous throw", async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: "FORBIDDEN" } });
    m.rpc.mockRejectedValueOnce(new Error("network"));
    m.rpc.mockImplementationOnce(() => { throw new Error("sync"); });
    for (let i = 0; i < 3; i++) expect(() => logErxEvent("suggestion_accepted", {})).not.toThrow();
    await flush(); // an unhandled rejection would fail the run
    expect(console.debug).toHaveBeenCalledTimes(3);
  });

  it("knows exactly the kinds the erx_events table allows", () => {
    expect([...ERX_EVENT_KINDS].sort()).toEqual([
      "rx_amended", "rx_issued", "safety_alert", "safety_override",
      "suggestion_accepted", "suggestion_edited", "suggestion_rejected", "suggestion_shown",
    ]);
  });
});
