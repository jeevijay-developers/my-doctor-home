import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import {
  cleanDiagnosis, clearSuggestionCache, diagnosisBigEnough, fetchSetSuggestions, fetchSuggestions, useDiagnosisSuggestions,
} from "./suggestions";

const DRUG = "11111111-1111-4111-8111-111111111111";
const medRows = [
  { med_key: "dolo 650 mg", name: "Dolo", strength: "650 mg", drug_id: DRUG, uses: 4, last_used: "2026-12-01", score: 5 },
  { med_key: "x", name: "  ", strength: "", drug_id: null, uses: 1 },
  { med_key: "pan 40", name: "Pan", strength: null, drug_id: "not-a-uuid", uses: 2 },
];
const setRows = [{ set_id: "s1", name: "Viral fever", matched_tag: "fever", use_count: 3 }, { set_id: 5, name: "bad" }];

beforeEach(() => {
  rpc.mockReset();
  clearSuggestionCache();
  rpc.mockImplementation(async (fn: string) => ({ data: fn === "get_rx_suggestions" ? medRows : setRows, error: null }));
});

describe("suggestions wrappers", () => {
  it("needs three characters and asks nothing below that", async () => {
    expect(diagnosisBigEnough("  fe ")).toBe(false);
    expect(diagnosisBigEnough("fev")).toBe(true);
    expect(await fetchSuggestions("p1", "fe")).toEqual([]);
    expect(await fetchSetSuggestions("p1", " fe ")).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends explicit nulls and a cleaned diagnosis, and reads only valid rows", async () => {
    const list = await fetchSuggestions(null, "  Viral   Fever ");
    expect(rpc).toHaveBeenCalledWith("get_rx_suggestions", { _practitioner_id: null, _diagnosis: "Viral Fever", _limit: 8 });
    expect(list).toEqual([
      { key: "dolo 650 mg", name: "Dolo", strength: "650 mg", drugId: DRUG, uses: 4 },
      { key: "pan 40", name: "Pan", strength: "", drugId: null, uses: 2 },
    ]);
    const sets = await fetchSetSuggestions(null, "viral fever");
    expect(rpc).toHaveBeenCalledWith("get_rx_set_suggestions", { _practitioner_id: null, _diagnosis: "viral fever" });
    expect(sets).toEqual([{ setId: "s1", name: "Viral fever", matchedTag: "fever", useCount: 3 }]);
  });

  it("caches per login and doctor, ignoring case and spacing", async () => {
    await fetchSuggestions("p1", "Fever", "a|b");
    await fetchSuggestions("p1", " fever ", "a|b");
    expect(rpc).toHaveBeenCalledTimes(1);
    await fetchSuggestions("p1", "fever", "c|d");
    await fetchSuggestions("p2", "fever", "a|b");
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("rejects when the call fails", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(fetchSuggestions("p1", "fever")).rejects.toThrow("boom");
    expect(cleanDiagnosis("  a   b ")).toBe("a b");
  });
});

describe("useDiagnosisSuggestions", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits 500 ms after typing stops, then returns both lists", async () => {
    const { result, rerender } = renderHook(({ d }) => useDiagnosisSuggestions("p1", d, true, "s"), { initialProps: { d: "fev" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    rerender({ d: "fever" });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(rpc).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(result.current.medicines).toHaveLength(2);
    expect(result.current.sets).toHaveLength(1);
  });

  it("asks nothing under three characters or while disabled, and shows nothing then", async () => {
    const short = renderHook(() => useDiagnosisSuggestions("p1", "fe", true, "s"));
    const off = renderHook(() => useDiagnosisSuggestions("p1", "fever", false, "s"));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(rpc).not.toHaveBeenCalled();
    expect(short.result.current.medicines).toEqual([]);
    expect(off.result.current.sets).toEqual([]);
  });

  it("shows nothing when the call fails, and drops answers when the diagnosis is cleared", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    const { result, rerender } = renderHook(({ d }) => useDiagnosisSuggestions("p1", d, true, "s"), { initialProps: { d: "fever" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(result.current.medicines).toEqual([]);
    rpc.mockImplementation(async (fn: string) => ({ data: fn === "get_rx_suggestions" ? medRows : setRows, error: null }));
    rerender({ d: "cough" });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(result.current.medicines).toHaveLength(2);
    rerender({ d: "co" });
    expect(result.current.medicines).toEqual([]);
  });
});
