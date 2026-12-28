/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import { fetchInsights, parseInsights, insightsRange, metricLabel, formatShare } from "./insights";

const full = {
  ok: true,
  range: { from: "2026-11-26", to: "2026-12-25" },
  totals: { prescriptions: 12, lines: 30, patients: 9 },
  top_diagnoses: [{ diagnosis: "viral fever", count: 4 }, { diagnosis: "", count: 1 }],
  top_medicines: [{ name: "Dolo", strength: "650 mg", generic: "Paracetamol", uses: 7 }, { name: "Pan", strength: null, generic: null, uses: 2 }],
  generic_share: 0.4,
  by_month: [{ month: "2026-11", prescriptions: 5, lines: 12 }, { month: "2026-12", prescriptions: 7, lines: 18 }],
  antibacterial: { lines: 3, share: 0.15 },
  controlled: { lines: 1 },
  unusual: [{ metric: "antibacterial_lines", current: 6, baseline_avg: 2.5 }],
};

beforeEach(() => rpc.mockReset());

describe("parseInsights", () => {
  it("maps the report and drops empty rows", () => {
    const r = parseInsights(full)!;
    expect(r.totals).toEqual({ prescriptions: 12, lines: 30, patients: 9 });
    expect(r.topDiagnoses).toEqual([{ diagnosis: "viral fever", count: 4 }]);
    expect(r.topMedicines[1]).toEqual({ name: "Pan", strength: null, generic: null, uses: 2 });
    expect(r.genericShare).toBe(0.4);
    expect(r.antibacterial).toEqual({ lines: 3, share: 0.15 });
    expect(r.unusual).toEqual([{ metric: "antibacterial_lines", current: 6, baseline_avg: 2.5 }]);
  });

  it("keeps null shares null and tolerates missing sections", () => {
    const r = parseInsights({ ok: true, generic_share: null, antibacterial: { lines: 0, share: null } })!;
    expect(r.genericShare).toBeNull();
    expect(r.antibacterial.share).toBeNull();
    expect(r.byMonth).toEqual([]);
    expect(r.totals.lines).toBe(0);
  });

  it("returns null for anything that is not an ok report", () => {
    expect(parseInsights(null)).toBeNull();
    expect(parseInsights({ ok: false, error: "FORBIDDEN" })).toBeNull();
    expect(parseInsights([])).toBeNull();
  });
});

describe("fetchInsights", () => {
  it("sends the explicit arguments, with null for every doctor", async () => {
    rpc.mockResolvedValue({ data: full, error: null });
    const out = await fetchInsights({ from: "2026-11-26", to: "2026-12-25", practitionerId: null });
    expect(rpc).toHaveBeenCalledWith("get_prescribing_analytics", { _from: "2026-11-26", _to: "2026-12-25", _practitioner_id: null });
    expect(out.ok).toBe(true);
  });

  it("sends the chosen doctor", async () => {
    rpc.mockResolvedValue({ data: full, error: null });
    await fetchInsights({ from: "a", to: "b", practitionerId: "pr1" });
    expect(rpc.mock.calls[0][1]._practitioner_id).toBe("pr1");
  });

  it.each(["FORBIDDEN", "FEATURE_OFF", "PAYLOAD_INVALID"])("maps %s", async (code) => {
    rpc.mockResolvedValue({ data: { ok: false, error: code }, error: null });
    expect(await fetchInsights({ from: "a", to: "b", practitionerId: null })).toEqual({ ok: false, error: code });
  });

  it("maps an unknown refusal, an RPC error, a odd answer and a throw to FAILED", async () => {
    const args = { from: "a", to: "b", practitionerId: null };
    rpc.mockResolvedValueOnce({ data: { ok: false, error: "WHAT" }, error: null });
    expect(await fetchInsights(args)).toEqual({ ok: false, error: "FAILED" });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    expect(await fetchInsights(args)).toEqual({ ok: false, error: "FAILED" });
    rpc.mockResolvedValueOnce({ data: "nope", error: null });
    expect(await fetchInsights(args)).toEqual({ ok: false, error: "FAILED" });
    rpc.mockRejectedValueOnce(new Error("offline"));
    expect(await fetchInsights(args)).toEqual({ ok: false, error: "FAILED" });
  });
});

describe("helpers", () => {
  it("builds a range of N days ending today", () => {
    expect(insightsRange("2026-12-25", 30)).toEqual({ from: "2026-11-26", to: "2026-12-25" });
    expect(insightsRange("2026-12-25", 365)).toEqual({ from: "2025-12-26", to: "2026-12-25" });
  });
  it("names metrics and formats shares", () => {
    expect(metricLabel("antibacterial_lines")).toBe("Antibacterial medicines");
    expect(metricLabel("controlled_lines")).toBe("Controlled medicines");
    expect(metricLabel("some_new_one")).toBe("some new one");
    expect(formatShare(0.4)).toBe("40%");
    expect(formatShare(0.1234)).toBe("12.3%");
    expect(formatShare(null)).toBe("-");
  });
});
