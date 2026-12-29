import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GuidelineSuggestions from "./GuidelineSuggestions";
import { clearGuidelineCache, parseGuidelineAnswer } from "@/lib/rx/kbSuggestions";

const { rpc, logged } = vi.hoisted(() => ({ rpc: vi.fn(), logged: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/lib/rx/events", () => ({ logErxEvent: logged }));

const item = (over: Record<string, unknown> = {}) => ({
  rec_id: "r1", medicine: "Zzkbcillin", drug_id: null, condition: "Zzkbitis", list_type: "core", schedule: "none", warnings: [],
  source: { title: "Zzkb list", attribution: "Zzkb attribution." }, reviewed_on: "2026-01-05", ...over,
});
const answer = (over: Record<string, unknown> = {}) => ({
  ok: true, matched: [{ condition: "Zzkbitis", how: "exact" }], items: [item()], hidden_for_patient: 0, not_checked: [], ...over,
});
const onAddLine = vi.fn(() => true);
const base = {
  diagnosis: "zzkbitis", practitionerId: null, patientId: "p1", consultMode: "in_person", medicines: [], scope: "c1|u1",
  historyNames: [] as string[], onAddLine,
};

async function show(data: unknown, over: Partial<typeof base> = {}, conditions: unknown[] = [{ id: "c1", label: "Zzkbitis" }]) {
  rpc.mockImplementation(async (fn: string) => ({ data: fn === "kb_list_conditions" ? conditions : data, error: null }));
  const r = render(<GuidelineSuggestions {...base} {...over} />);
  await act(() => vi.advanceTimersByTimeAsync(600));
  return r;
}

beforeEach(() => { vi.useFakeTimers(); clearGuidelineCache(); localStorage.clear(); rpc.mockReset(); logged.mockReset(); onAddLine.mockClear(); });
afterEach(() => vi.useRealTimers());

describe("GuidelineSuggestions", () => {
  it("labels and credits the row, and a tap adds the generic name only", async () => {
    await show(answer());
    expect(screen.getByText(/aid only/)).toBeInTheDocument();
    expect(screen.getByText(/Zzkb attribution\. Reviewed for Doctylia\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add Zzkbcillin from guideline" }));
    expect(onAddLine).toHaveBeenCalledWith({
      name: "Zzkbcillin", generic: "Zzkbcillin", strength: "", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after",
    });
    expect(logged).toHaveBeenCalledWith("suggestion_accepted", expect.objectContaining({ rec_id: "r1", context: "guideline" }));
  });
  it("shows the schedule, warnings, hidden count, missing facts and closest match", async () => {
    await show(answer({
      matched: [{ condition: "Zzkbitis", how: "fuzzy" }], hidden_for_patient: 2, not_checked: ["age", "kidney"],
      items: [item({ schedule: "unknown", warnings: [{ tier: "warn", code: "X", message: "Zz warning" }] })],
    }));
    expect(screen.getByText("Schedule not known")).toBeInTheDocument();
    expect(screen.getByText("Zzkbcillin: Zz warning")).toBeInTheDocument();
    expect(screen.getByText(/2 suggestions hidden/)).toBeInTheDocument();
    expect(screen.getByText("Age, Kidney function not recorded: those checks were not run.")).toBeInTheDocument();
    expect(screen.getByText(/closest match: Zzkbitis/)).toBeInTheDocument();
  });
  it("does not repeat a medicine the history row offers", async () => {
    await show(answer(), { historyNames: ["Tab. Zzkbcillin 500 mg"] });
    expect(screen.queryByRole("button", { name: /Add Zzkbcillin/ })).not.toBeInTheDocument();
    expect(screen.getByText("Also in the guideline, offered above: Zzkbcillin.")).toBeInTheDocument();
  });
  it("dismisses one chip and logs it", async () => {
    await show(answer());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Zzkbcillin" }));
    expect(screen.queryByRole("button", { name: /Add Zzkbcillin/ })).not.toBeInTheDocument();
    expect(logged).toHaveBeenCalledWith("suggestion_rejected", expect.objectContaining({ rec_id: "r1" }));
  });
  it("renders nothing when the feature is off or the call fails", async () => {
    const off = await show({ ok: false, error: "FEATURE_OFF" });
    expect(off.container).toBeEmptyDOMElement();
  });
  it("stays out of the way while nothing is approved, even with the switch on", async () => {
    const empty = await show(answer({ items: [], matched: [] }), {}, []);
    expect(empty.container).toBeEmptyDOMElement();
  });
  it("shows limits and the condition on screen, and asks again on return to the tab", async () => {
    await show(answer({ items: [item({ restrictions: "Age: > 8 years" })] }));
    expect(screen.getByText("Zzkbcillin: Age: > 8 years")).toBeInTheDocument();
    expect(screen.getByText("for Zzkbitis")).toBeInTheDocument();
    rpc.mockClear();
    act(() => { window.dispatchEvent(new Event("focus")); });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(rpc.mock.calls.filter((c) => c[0] === "get_rx_kb_suggestions")).toHaveLength(1);
  });
  it("asks for the patient", async () => {
    await show({ ok: false, error: "PATIENT_REQUIRED" }, { patientId: "" });
    expect(screen.getByText(/Choose the patient/)).toBeInTheDocument();
  });
  it("can be hidden, stays hidden and asks nothing while hidden", async () => {
    const first = await show(answer());
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    first.unmount();
    rpc.mockClear(); clearGuidelineCache();
    await show(answer());
    expect(screen.getByRole("button", { name: "Show guideline suggestions" })).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("parseGuidelineAnswer", () => {
  it("drops rows without an id or a medicine and ignores a bad drug id", () => {
    const a = parseGuidelineAnswer(answer({ items: [item({ drug_id: "x" }), item({ rec_id: "" }), item({ medicine: null })] }));
    expect(a.state === "ok" && a.items.map((i) => i.drugId)).toEqual([null]);
  });
});
