/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, configure, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createTableMock } from "@/test/tableMock";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { CHECK_TIMEOUT_MS, type SafetyAlert } from "@/lib/rx/safetyApi";
import { fromMedicineItems } from "../rxShared";
import SafetyPanel, { RECHECK_AFTER_MS, type SafetyState } from "./SafetyPanel";
import PrescriptionsPage from "../../PrescriptionsPage";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
const who = vi.hoisted(() => ({ denied: [] as string[], role: "owner" }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: (k: string) => !who.denied.includes(k), isStaff: false, role: who.role, myPractitionerId: null }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined }),
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();
// The server check waits for a pause in the typing, which leaves little of the default second on a busy machine.
configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 20000 });

const dolo: MedicineItem = { name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" };
const pan: MedicineItem = { ...dolo, name: "Pan", strength: "40 mg" };
// Picked from the drug list, so its schedule is known.
const LINK = "11111111-1111-4111-8111-111111111111";
const linkedPan: MedicineItem = { ...pan, drug_id: LINK };
const panel = (items: MedicineItem[], props: Partial<React.ComponentProps<typeof SafetyPanel>> = {}) =>
  <SafetyPanel patientId="p1" medicines={fromMedicineItems(items)} {...props} />;
const allergy = (line: number): SafetyAlert =>
  ({ tier: "block", code: "ALLERGY_DIRECT", line, message: "Patient has a recorded allergy to Paracetamol (severe)", source: "patient record" });
const checked = { rules: 3, kinds: ["allergy", "interaction", "schedule"], version: 42 };
const serverSays = (alerts: SafetyAlert[], over: Partial<typeof checked> = {}) => {
  mock.current.rpcs.check_prescription_safety = () => ({ ok: true, checked: { ...checked, ...over }, alerts });
};
// The server's rule in these tests: every Dolo line is an allergy.
const doloIsAllergy = () => {
  mock.current.rpcs.check_prescription_safety = (args: any) => ({
    ok: true, checked, alerts: args._medicines.flatMap((m: MedicineItem, i: number) => (m.name === "Dolo" ? [allergy(i)] : [])),
  });
};
const calls = (fn: string) => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === fn).map((c: any[]) => c[1]);
const reasonBoxes = () => screen.queryAllByRole("textbox", { name: /Reason to continue/ });
const region = () => screen.getByRole("region", { name: "Safety checks" });

beforeEach(() => {
  vi.clearAllMocks();
  erx.enabled = true;
  who.denied = [];
  who.role = "owner";
  mock.current = createTableMock();
});

describe("SafetyPanel", () => {
  it("shows server and client alerts together by tier, most serious first", async () => {
    mock.current.tables.patient_medications = { data: [{ medicine_name: "Pan 40 mg", status: "active", end_date: null }], error: null };
    serverSays([
      { tier: "warn", code: "INTERACTION", line: 2, message: "Pan interacts with Dolo", source: "s" },
      allergy(0),
    ]);
    render(panel([dolo, dolo, pan]));
    await screen.findByText(/Patient is already taking Pan 40 mg/);
    await screen.findByText(/recorded allergy/);
    const lists = within(region()).getAllByRole("list");
    expect(lists.map((l) => l.getAttribute("aria-label"))).toEqual(["Serious", "Warning", "Note"]);
    // The server's allergy text does not name the medicine, so the panel does.
    expect(lists[0]).toHaveTextContent("Dolo 650 mg: Patient has a recorded allergy to Paracetamol (severe)");
    expect(lists[0].parentElement?.className).toContain("destructive");
    expect(lists[1]).toHaveTextContent("Pan interacts with Dolo");
    expect(lists[1]).toHaveTextContent(/more than once/);
    expect(lists[1].parentElement?.className).toContain("warning");
    expect(lists[2]).toHaveTextContent(/already taking/);
  });

  it("shows an alert found by both sides once", async () => {
    serverSays([{ tier: "warn", code: "DUPLICATE_ON_SLIP", line: 1, message: "Dolo 650 mg is on this prescription more than once.", source: "server" }]);
    render(panel([dolo, dolo]));
    await screen.findByText(/3 clinical rules active/);
    expect(screen.getAllByText(/more than once/)).toHaveLength(1);
  });

  it("always states which checks ran, even with nothing to report", async () => {
    render(panel([pan]));
    expect(region()).toHaveTextContent("Checked: duplicate therapy");
    await waitFor(() => expect(region()).not.toHaveTextContent(/current medicines/));
    expect(within(region()).queryAllByRole("list")).toHaveLength(0);
  });

  it("loads only the patient's active medicines that were not deleted", async () => {
    render(panel([pan]));
    await waitFor(() => expect(mock.current.opsOf("patient_medications")).toHaveLength(1));
    const q = mock.current.opsOf("patient_medications")[0];
    expect(mock.current.hasOp(q, "eq", "patient_id", "p1")).toBe(true);
    expect(mock.current.hasOp(q, "eq", "status", "active")).toBe(true);
    expect(mock.current.hasOp(q, "is", "deleted_at", null)).toBe(true);
  });

  it("recomputes when the medicines change", async () => {
    const { rerender } = render(panel([dolo]));
    expect(screen.queryByRole("list", { name: "Warning" })).toBeNull();
    rerender(panel([dolo, dolo]));
    expect(await screen.findByRole("list", { name: "Warning" })).toBeTruthy();
    rerender(panel([dolo]));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Warning" })).toBeNull());
  });

  it("says when the current medicines could not be read, and tries again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mock.current.tables.patient_medications = { data: null, error: { message: "timeout" } };
    render(panel([pan]));
    expect(await screen.findByText(/current medicines could not be loaded/i)).toBeTruthy();
    mock.current.tables.patient_medications = { data: [{ medicine_name: "Pan", status: "active", end_date: null }], error: null };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/already taking Pan/)).toBeTruthy();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it("says when there is no patient record, or no access to it, and asks nothing", () => {
    const { rerender } = render(panel([pan], { patientId: "" }));
    expect(region()).toHaveTextContent(/current medicines not checked: no patient record/i);
    who.denied = ["patients.medical_records"];
    rerender(panel([pan]));
    expect(region()).toHaveTextContent(/current medicines not checked: no access to medical records/i);
    expect(mock.current.opsOf("patient_medications")).toHaveLength(0);
  });

  it.each([
    ["hides them", () => false],
    ["cannot be asked", () => ({ data: null, error: { message: "timeout" } })],
  ])("tells a doctor login that an empty list may be hidden when the clinic's visibility rule %s", async (_when, answer) => {
    who.role = "doctor";
    mock.current.rpcs.clinical_row_visible = answer;
    render(panel([pan]));
    await waitFor(() => expect(region()).toHaveTextContent(/current medicines not checked: .*hidden by the clinic's visibility setting/i));
    expect(mock.current.client.rpc).toHaveBeenCalledWith("clinical_row_visible", { _doctor_id: "doc-1", _patient_id: "p1", _practitioner_id: null });
  });

  it("adds nothing for a doctor login who may see the patient's record", async () => {
    who.role = "doctor";
    mock.current.rpcs.clinical_row_visible = () => true;
    render(panel([pan]));
    await waitFor(() => expect(mock.current.client.rpc).toHaveBeenCalled());
    await waitFor(() => expect(region()).not.toHaveTextContent(/current medicines/i));
  });

  it("does not ask about visibility for the owner", async () => {
    render(panel([pan]));
    await waitFor(() => expect(region()).not.toHaveTextContent(/current medicines/i));
    expect(mock.current.client.rpc).not.toHaveBeenCalledWith("clinical_row_visible", expect.anything());
  });

  it("drops the previous patient's medicines as soon as another patient is chosen", async () => {
    mock.current.tables.patient_medications = (ops: any[]) => ({
      data: ops.some((o) => o[0] === "eq" && o[2] === "p1") ? [{ medicine_name: "Pan", status: "active", end_date: null }] : [], error: null,
    });
    const { rerender } = render(panel([pan]));
    await screen.findByText(/already taking Pan/);
    rerender(panel([pan], { patientId: "p2" }));
    expect(screen.queryByText(/already taking Pan/)).toBeNull();
    await waitFor(() => expect(mock.current.opsOf("patient_medications")).toHaveLength(2));
    expect(screen.queryByText(/already taking Pan/)).toBeNull();
  });

  it("is absent and asks the database nothing when erx is off", async () => {
    erx.enabled = false;
    const { container } = render(panel([dolo, dolo]));
    await Promise.resolve();
    expect(container.textContent).toBe("");
    expect(mock.current.opsOf("patient_medications")).toHaveLength(0);
  });
});

describe("SafetyPanel - the server check", () => {
  let state: SafetyState | null;
  const onState = (v: SafetyState | null) => { state = v; };
  beforeEach(() => { state = null; });

  it("asks once after a change, with the saved shape of the lines", async () => {
    serverSays([]);
    const { rerender } = render(panel([], { consultMode: "" }));
    rerender(panel([pan], { consultMode: "video" }));
    rerender(panel([dolo], { consultMode: "video" }));
    expect(calls("check_prescription_safety")).toHaveLength(0);
    await screen.findByText(/3 clinical rules active/);
    expect(calls("check_prescription_safety")).toEqual([{ _doctor_id: "doc-1", _patient_id: "p1", _medicines: [dolo], _consult_mode: "video" }]);
  });

  it("states what was checked, how many rules are active and their version", async () => {
    serverSays([]);
    render(panel([linkedPan], { consultMode: "video" }));
    await waitFor(() => expect(region()).toHaveTextContent(
      "Checked: duplicate therapy, allergies, interactions, medicine schedules. 3 clinical rules active (version 42).",
    ));
  });

  it("says when no clinical rules are active", async () => {
    serverSays([], { rules: 0, kinds: ["allergy", "schedule"] });
    render(panel([pan]));
    expect(await screen.findByText(/No clinical rules are active yet: only duplicate therapy, allergy and schedule checks ran\./)).toBeTruthy();
  });

  it("does not claim checks that need a patient record when there is none", async () => {
    serverSays([], { rules: 0, kinds: ["schedule"] });
    const { rerender } = render(panel([pan], { patientId: "" }));
    expect(await screen.findByText(/only duplicate therapy and schedule checks ran\./)).toBeTruthy();
    serverSays([], { kinds: ["kidney", "pregnancy", "schedule"] });
    rerender(panel([dolo], { patientId: "" }));
    await screen.findByText(/3 clinical rules active/);
    expect(region()).not.toHaveTextContent(/kidney|pregnancy/);
    expect(region()).toHaveTextContent(/allergies.* not checked/i);
  });

  it("shows an unavailable check, does not hold up saving, and can be asked again", async () => {
    mock.current.rpcs.check_prescription_safety = () => ({ data: null, error: { message: "timeout" } });
    render(panel([dolo], { onState }));
    expect(await screen.findByText(/Safety check unavailable/)).toBeTruthy();
    expect(region()).toHaveTextContent("Checked: duplicate therapy");
    expect(region()).not.toHaveTextContent(/rules active/);
    expect(state).toMatchObject({ settled: true, missing: 0, checked: null });
    doloIsAllergy();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/recorded allergy/)).toBeTruthy();
    expect(screen.queryByText(/Safety check unavailable/)).toBeNull();
  });

  it("keeps a known allergy and its reason when a later check fails", async () => {
    doloIsAllergy();
    const { rerender } = render(panel([dolo], { onState }));
    await screen.findByText(/recorded allergy/);
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    mock.current.rpcs.check_prescription_safety = () => ({ data: null, error: { message: "timeout" } });
    rerender(panel([dolo, pan], { onState }));
    await screen.findByText(/Safety check unavailable/);
    expect(reasonBoxes()[0]).toHaveValue("Tolerated before");
    expect(state).toMatchObject({ settled: true, missing: 0 });
  });

  it("still requires a reason for a known allergy when the strength is changed and that check fails", async () => {
    doloIsAllergy();
    const { rerender } = render(panel([{ ...dolo, generic: "Paracetamol", drug_id: "d1" }], { onState }));
    await screen.findByText(/recorded allergy/);
    mock.current.rpcs.check_prescription_safety = () => ({ data: null, error: { message: "timeout" } });
    // As the form does it: another strength is no longer the linked drug.
    rerender(panel([{ ...dolo, strength: "500 mg" }], { onState }));
    await screen.findByText(/Safety check unavailable/);
    expect(screen.getByText(/recorded allergy/)).toBeTruthy();
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    expect(state).toMatchObject({ missing: 0, overrides: [{ code: "ALLERGY_DIRECT", line: 0, reason: "Tolerated before" }] });
  });

  it.each(["INTERACTION", "BANNED_COMBO"])("keeps a known serious %s and its reasons when the days change and that check fails", async (code) => {
    const clash = (line: number): SafetyAlert => ({ tier: "block", code, line, message: "Dolo and Pan do not go together", source: "s", rule_id: "r1" });
    serverSays([clash(0), clash(1)]);
    const { rerender } = render(panel([dolo, pan], { onState }));
    await waitFor(() => expect(reasonBoxes()).toHaveLength(2));
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    mock.current.rpcs.check_prescription_safety = () => ({ data: null, error: { message: "timeout" } });
    rerender(panel([{ ...dolo, durationDays: 7 }, pan], { onState }));
    await screen.findByText(/Safety check unavailable/);
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    expect(state?.alerts).toEqual([clash(0), clash(1)]);
    expect(reasonBoxes()[0]).toHaveValue("Tolerated before");
    fireEvent.change(reasonBoxes()[1], { target: { value: "No alternative" } });
    expect(state).toMatchObject({ missing: 0, overrides: [{ code, line: 0, reason: "Tolerated before" }, { code, line: 1, reason: "No alternative" }] });
  });

  it("does not say that saving is possible while a kept serious alert needs a reason", async () => {
    doloIsAllergy();
    const { rerender } = render(panel([dolo], { onState }));
    await screen.findByText(/recorded allergy/);
    mock.current.rpcs.check_prescription_safety = () => ({ data: null, error: { message: "timeout" } });
    rerender(panel([dolo, pan], { onState }));
    await screen.findByText(/Safety check unavailable/);
    expect(region()).toHaveTextContent("The latest check failed. Earlier alerts are kept; write a reason for each serious one to save.");
    expect(region()).not.toHaveTextContent(/You can still save/);
  });

  it("never moves a reason to the other row of the same medicine", async () => {
    mock.current.rpcs.check_prescription_safety = (args: any) => ({ ok: true, checked, alerts: args._medicines.map((_: unknown, i: number) => allergy(i)) });
    const other = { ...dolo, strength: "500 mg" };
    const first = render(panel([dolo, other], { onState }));
    await waitFor(() => expect(reasonBoxes()).toHaveLength(2));
    fireEvent.change(reasonBoxes()[0], { target: { value: "Reason for the 650" } });
    first.rerender(panel([other], { onState }));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    expect(reasonBoxes()[0]).toHaveValue("");
    first.unmount();

    // Two rows that read the same cannot be told apart: the reason is asked again, not handed on.
    const second = render(panel([dolo, { ...dolo, durationDays: 9 }], { onState }));
    await waitFor(() => expect(reasonBoxes()).toHaveLength(2));
    fireEvent.change(reasonBoxes()[0], { target: { value: "Reason for row one" } });
    second.rerender(panel([{ ...dolo, durationDays: 9 }], { onState }));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    expect(reasonBoxes()[0]).toHaveValue("");
  });

  it("does not let Save through before the patient's current medicines were read", async () => {
    let answer: (v: unknown) => void = () => {};
    const slow = new Promise((r) => { answer = r; });
    mock.current.tables.patient_medications = () => ({ then: (res: any, rej: any) => slow.then(res, rej) }) as any;
    serverSays([]);
    render(panel([dolo], { onState }));
    await screen.findByText(/3 clinical rules active/);
    expect(state?.settled).toBe(false);
    await act(async () => { answer({ data: [{ medicine_name: "Dolo 650 mg", status: "active", end_date: null }], error: null }); });
    await waitFor(() => expect(state?.settled).toBe(true));
    expect(state?.alerts.map((a) => a.code)).toEqual(["ALREADY_TAKING"]);
  });

  it("does not wait for ever for the current medicines", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mock.current.tables.patient_medications = () => ({ then: () => {} }) as any;
      serverSays([]);
      render(panel([dolo], { onState }));
      await screen.findByText(/3 clinical rules active/);
      expect(state?.settled).toBe(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS); });
      await waitFor(() => expect(state?.settled).toBe(true));
      expect(region()).toHaveTextContent(/Loading current medicines/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks a reason of at least 5 characters for every serious alert, and only for those", async () => {
    doloIsAllergy();
    render(panel([dolo, dolo], { onState }));
    await waitFor(() => expect(reasonBoxes()).toHaveLength(2));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 2 }));
    fireEvent.change(reasonBoxes()[0], { target: { value: "  ok  " } });
    expect(state?.missing).toBe(2);
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    expect(state?.missing).toBe(1);
    fireEvent.change(reasonBoxes()[1], { target: { value: " No alternative " } });
    expect(state?.missing).toBe(0);
    expect(state?.overrides).toEqual([
      { code: "ALLERGY_DIRECT", line: 0, reason: "Tolerated before" },
      { code: "ALLERGY_DIRECT", line: 1, reason: "No alternative" },
    ]);
  });

  it("drops the reason when its alert goes away", async () => {
    doloIsAllergy();
    const { rerender } = render(panel([dolo], { onState }));
    await screen.findByText(/recorded allergy/);
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    rerender(panel([pan], { onState }));
    expect(reasonBoxes()).toHaveLength(0);
    await waitFor(() => expect(state).toMatchObject({ settled: true, overrides: [] }));
    rerender(panel([dolo], { onState }));
    await screen.findByText(/recorded allergy/);
    expect(reasonBoxes()[0]).toHaveValue("");
  });

  it("keeps a reason with its medicine when an earlier row is removed", async () => {
    mock.current.rpcs.check_prescription_safety = (args: any) => ({ ok: true, checked, alerts: args._medicines.map((_: unknown, i: number) => allergy(i)) });
    const { rerender } = render(panel([dolo, pan], { onState }));
    await waitFor(() => expect(reasonBoxes()).toHaveLength(2));
    fireEvent.change(screen.getByRole("textbox", { name: /Reason to continue.*Dolo/ }), { target: { value: "Reason for Dolo" } });
    rerender(panel([pan], { onState }));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    expect(reasonBoxes()).toHaveLength(1);
    expect(reasonBoxes()[0]).toHaveValue("");
  });

  it("never uses a reason written for another patient", async () => {
    doloIsAllergy();
    const { rerender } = render(panel([dolo], { onState }));
    await screen.findByText(/recorded allergy/);
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    rerender(panel([dolo], { onState, patientId: "p2" }));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    expect(reasonBoxes()[0]).toHaveValue("");
  });

  it("ignores a late answer for lines that have changed since", async () => {
    let answerFirst: (v: unknown) => void = () => {};
    mock.current.rpcs.check_prescription_safety = (args: any) =>
      args._medicines[0].name === "Dolo" ? new Promise((r) => { answerFirst = r; }) : { ok: true, checked, alerts: [] };
    const { rerender } = render(panel([dolo], { onState }));
    await waitFor(() => expect(calls("check_prescription_safety")).toHaveLength(1));
    rerender(panel([pan], { onState }));
    answerFirst({ ok: true, checked, alerts: [allergy(0)] });
    await waitFor(() => expect(state?.settled).toBe(true));
    expect(screen.queryByText(/recorded allergy/)).toBeNull();
  });

  it("logs each distinct alert once, without clinical text", async () => {
    doloIsAllergy();
    const logged = { current: new Set<string>() };
    const { rerender, unmount } = render(panel([dolo], { logged }));
    await waitFor(() => expect(calls("log_erx_event")).toHaveLength(1));
    expect(calls("log_erx_event")[0]).toEqual({ _kind: "safety_alert", _ref: { code: "ALLERGY_DIRECT", tier: "block", line: 0, med_key: "dolo 650 mg" } });
    rerender(panel([dolo, pan], { logged }));
    await waitFor(() => expect(calls("check_prescription_safety")).toHaveLength(2));
    await screen.findByText(/3 clinical rules active/);
    // Mounted again in the same form (the template was changed): still the same session.
    unmount();
    render(panel([dolo], { logged }));
    await screen.findByText(/3 clinical rules active/);
    expect(calls("log_erx_event")).toHaveLength(1);
  });

  it("checks again when the window is back: an allergy recorded in another tab asks for a reason", async () => {
    serverSays([]);
    render(panel([dolo], { onState }));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 0 }));
    doloIsAllergy();
    fireEvent.focus(window);
    // A Save pressed now has to wait for the new answer.
    await waitFor(() => expect(state?.settled).toBe(false));
    await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
    expect(reasonBoxes()).toHaveLength(1);
  });

  it("keeps the known alerts and reasons on screen while it checks again", async () => {
    mock.current.tables.patient_medications = { data: [{ medicine_name: "Dolo 650 mg", status: "active", end_date: null }], error: null };
    doloIsAllergy();
    render(panel([dolo], { onState }));
    await screen.findByText(/recorded allergy/);
    await screen.findByText(/already taking/);
    fireEvent.change(reasonBoxes()[0], { target: { value: "Tolerated before" } });
    mock.current.rpcs.check_prescription_safety = () => new Promise(() => {});
    fireEvent.focus(window);
    await waitFor(() => expect(mock.current.opsOf("patient_medications")).toHaveLength(2));
    expect(state).toMatchObject({ settled: false, missing: 0 });
    expect(state?.alerts.map((a) => a.code)).toEqual(["ALLERGY_DIRECT", "ALREADY_TAKING"]);
    expect(reasonBoxes()[0]).toHaveValue("Tolerated before");
  });

  it("does not let an old answer stand at Save: it is asked again then, and not before", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serverSays([]);
      const { rerender } = render(panel([dolo], { onState }));
      await waitFor(() => expect(state?.settled).toBe(true));
      doloIsAllergy();
      await act(async () => { await vi.advanceTimersByTimeAsync(RECHECK_AFTER_MS); });
      expect(state?.settled).toBe(false);
      expect(calls("check_prescription_safety")).toHaveLength(1);
      expect(region()).toHaveTextContent(/3 clinical rules active/);
      rerender(panel([dolo], { onState, flush: true }));
      await waitFor(() => expect(state).toMatchObject({ settled: true, missing: 1 }));
      expect(calls("check_prescription_safety")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("the patient's details a rule needs", () => {
    const kinds = ["allergy", "dose_limit", "elderly", "kidney", "pregnancy", "schedule"];
    const patient = (age: number | null, gender = "female") => { mock.current.tables.patients = { data: [{ age, gender }], error: null }; };
    const flags = (pregnancy: string, lactating: boolean, kidney: string) => {
      mock.current.tables.patient_clinical_flags = { data: [{ pregnancy, lactating, kidney }], error: null };
    };
    const claimed = () => /Checked: ([^.]*)\./.exec(region().textContent ?? "")?.[1];
    beforeEach(() => { serverSays([], { kinds }); });

    it("does not say that something was checked when it is not recorded", async () => {
      patient(null);
      render(panel([linkedPan]));
      await waitFor(() => expect(region()).toHaveTextContent(
        "Not checked, because the patient's record does not say enough: age-based dose limits, age, kidney function, pregnancy, breastfeeding.",
      ));
      expect(claimed()).toBe("duplicate therapy, allergies, daily dose limits, medicine schedules");
    });

    it("counts them as checked when they are recorded", async () => {
      patient(34);
      flags("no", false, "normal");
      render(panel([linkedPan]));
      await waitFor(() => expect(claimed()).toBe(
        "duplicate therapy, allergies, daily dose limits, age, kidney function, pregnancy, breastfeeding, medicine schedules",
      ));
      expect(region()).not.toHaveTextContent(/not checked/i);
    });

    it("treats a row with unknown values as not recorded, and breastfeeding on its own", async () => {
      patient(34);
      flags("unknown", true, "unknown");
      render(panel([pan]));
      await waitFor(() => expect(region()).toHaveTextContent(/does not say enough: kidney function, pregnancy\./));
      expect(claimed()).toMatch(/breastfeeding/);
    });

    it("says nothing about pregnancy for a male patient", async () => {
      patient(34, "male");
      render(panel([pan]));
      await waitFor(() => expect(region()).toHaveTextContent(/does not say enough: kidney function\./));
      expect(region()).not.toHaveTextContent(/pregnancy|breastfeeding/);
    });

    it.each([
      ["the read fails", () => { mock.current.tables.patient_clinical_flags = { data: null, error: { message: "timeout" } }; }],
      ["this login has no access to medical records", () => { who.denied = ["patients.medical_records"]; }],
      ["the clinic's visibility rule may hide them", () => { who.role = "doctor"; mock.current.rpcs.clinical_row_visible = () => false; }],
    ])("does not claim the check when %s", async (_when, setUp) => {
      patient(34);
      setUp();
      render(panel([pan]));
      await waitFor(() => expect(region()).toHaveTextContent(
        /May not have been checked, because the patient's record could not be read: kidney function, pregnancy, breastfeeding\./,
      ));
      expect(claimed()).not.toMatch(/kidney|pregnancy/);
    });

    it("reads them again when the window is back", async () => {
      patient(34);
      render(panel([pan]));
      await waitFor(() => expect(region()).toHaveTextContent(/does not say enough/));
      flags("no", false, "normal");
      fireEvent.focus(window);
      await waitFor(() => expect(claimed()).toMatch(/kidney function, pregnancy, breastfeeding/));
    });

    it("does not read them when no active rule needs them", async () => {
      serverSays([]);
      render(panel([pan]));
      await screen.findByText(/3 clinical rules active/);
      expect(mock.current.opsOf("patient_clinical_flags")).toHaveLength(0);
    });
  });

  describe("the details of a medicine a rule needs", () => {
    const kinds = ["dose_limit", "interaction", "schedule", "schedule_policy"];
    const checkedNames = () => /Checked: ([^.]*)\./.exec(region().textContent ?? "")?.[1];
    const show = async (items: MedicineItem[], consultMode = "video") => {
      render(panel(items, { consultMode }));
      await screen.findByText(/3 clinical rules active/);
    };
    beforeEach(() => {
      serverSays([], { kinds });
      mock.current.tables.patients = { data: [{ age: 34, gender: "male" }], error: null };
    });

    it("names a medicine that is not linked to the drug list: its schedule is not known", async () => {
      await show([linkedPan, dolo]);
      expect(region()).toHaveTextContent("Schedule not known, so limits by schedule were not checked: Dolo 650 mg.");
      expect(checkedNames()).toMatch(/medicine schedules, consultation type limits/);
    });

    it("uses the server's list of lines with an unknown schedule, also for a linked imported drug", async () => {
      mock.current.rpcs.check_prescription_safety = () => ({ ok: true, checked: { ...checked, kinds }, alerts: [], schedule_unknown_lines: [0] });
      await show([linkedPan, dolo]);
      // Pan is linked but its source gives no schedule; Dolo is not listed by the server, so it is not named.
      expect(region()).toHaveTextContent("Schedule not known, so limits by schedule were not checked: Pan 40 mg.");
      expect(region()).not.toHaveTextContent(/not checked: Pan 40 mg, Dolo/);
    });

    it("an empty server list names nobody; an answer without the list falls back to unlinked lines", async () => {
      mock.current.rpcs.check_prescription_safety = () => ({ ok: true, checked: { ...checked, kinds }, alerts: [], schedule_unknown_lines: [] });
      await show([linkedPan, linkedPan]);
      expect(region()).not.toHaveTextContent(/Schedule not known/);
    });

    it("does not claim the schedule checks when no medicine is linked", async () => {
      await show([dolo]);
      expect(checkedNames()).toBe("duplicate therapy, daily dose limits, interactions");
      expect(region()).toHaveTextContent(/Schedule not known.*: Dolo 650 mg\./);
    });

    it("names it without any active rule too", async () => {
      serverSays([], { rules: 0, kinds: ["allergy", "schedule"] });
      render(panel([linkedPan, dolo]));
      await screen.findByText(/No clinical rules are active yet/);
      expect(region()).toHaveTextContent(/Schedule not known.*: Dolo 650 mg\./);
    });

    it("names the medicines whose daily dose cannot be worked out", async () => {
      await show([linkedPan, { ...linkedPan, name: "Calpol", strength: "125 mg/5 ml" }, { ...linkedPan, name: "Augmentin", strength: "500 mg + 125 mg" }]);
      expect(region()).toHaveTextContent("Daily dose not known, so dose limits not checked for 2 line(s): Calpol 125 mg/5 ml, Augmentin 500 mg + 125 mg.");
      expect(checkedNames()).toMatch(/daily dose limits/);
    });

    it("does not claim the dose limits when no daily dose can be worked out", async () => {
      await show([{ ...linkedPan, dose_amount: 5, unit: "ml" }]);
      expect(checkedNames()).toBe("duplicate therapy, interactions, medicine schedules, consultation type limits");
      expect(region()).toHaveTextContent(/Daily dose not known.*: Pan 40 mg\./);
    });

    it("says nothing about the daily dose without such a rule, and nothing when all is known", async () => {
      serverSays([], { kinds: ["schedule"] });
      await show([{ ...linkedPan, strength: "125 mg/5 ml" }]);
      expect(region()).not.toHaveTextContent(/not known/);
    });

    it("does not claim the limits by consultation type when none is chosen", async () => {
      await show([linkedPan], "");
      expect(checkedNames()).toBe("duplicate therapy, daily dose limits, interactions, medicine schedules");
      expect(region()).toHaveTextContent("Limits by consultation type need a consultation type.");
    });
  });

  it("asks and reports nothing when erx is off", async () => {
    erx.enabled = false;
    doloIsAllergy();
    const { container } = render(panel([dolo], { onState, flush: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(container.textContent).toBe("");
    expect(mock.current.rpc).not.toHaveBeenCalled();
    expect(state).toBeNull();
  });
});

describe("New prescription form", () => {
  const PAT = "22222222-2222-4222-8222-222222222222";
  const inserted = () =>
    mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));

  beforeEach(() => {
    mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    mock.current.tables.patient_medications = { data: [{ medicine_name: "Dolo 650 mg", status: "active", end_date: null }], error: null };
    mock.current.tables.prescriptions = (ops: any[]) => {
      if (ops.some((o) => o[0] === "insert")) return { data: { id: "new", patient_id: PAT, patient_name: "Aaryan", date: "2026-12-25", medicines: [] }, error: null };
      if (ops.some((o) => o[0] === "eq" && o[1] === "patient_id")) {
        return { data: [{ id: "r1", date: "2026-12-20", diagnosis: "Fever", medicines: [dolo, { ...dolo, name: "Tab Dolo", strength: "500 mg" }] }], error: null };
      }
      return { data: [], count: 0, error: null };
    };
  });

  it("shows the alerts under the medicines; warnings and an unavailable check never block saving", async () => {
    render(<MemoryRouter initialEntries={[`/admin/prescriptions?new=1&patient=${PAT}`]}><PrescriptionsPage /></MemoryRouter>);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: /Previous prescriptions/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription/ }));
    expect(await within(dialog).findByRole("list", { name: "Warning" })).toBeTruthy();
    expect(await within(dialog).findByText(/Patient is already taking Dolo 650 mg/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /save prescription/i }));
    await waitFor(() => expect(inserted()).toHaveLength(1));
    expect(inserted()[0].medicines).toHaveLength(2);
  });

  it("has no safety panel with smart prescribing off", async () => {
    erx.enabled = false;
    render(<MemoryRouter initialEntries={["/admin/prescriptions"]}><PrescriptionsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    await screen.findByRole("dialog");
    expect(screen.queryByRole("region", { name: "Safety checks" })).toBeNull();
    expect(mock.current.opsOf("patient_medications")).toHaveLength(0);
  });
});
