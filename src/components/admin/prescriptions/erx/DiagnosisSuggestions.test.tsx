/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DiagnosisSuggestions from "./DiagnosisSuggestions";
import PrescriptionsPage from "../../PrescriptionsPage";
import { clearSuggestionCache } from "@/lib/rx/suggestions";
import { clearUsualCache } from "@/lib/rx/usual";
import { emptyMedicineFormItem } from "../rxShared";
import type { MedicineFormItem } from "../rxShared";
import type { RxSet } from "@/lib/rx/sets";
import { createTableMock } from "@/test/tableMock";

const rpc = vi.hoisted(() => vi.fn());
const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
const prac = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: false, role: "owner", myPractitionerId: null }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => prac.current ?? { isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined },
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const DRUG = "11111111-1111-4111-8111-111111111111";
const set: RxSet = {
  id: "s1", practitioner_id: null, name: "Viral fever set", diagnosis_tags: ["fever"], use_count: 1,
  payload: { medicines: [] },
};

const answer = (fn: string) => {
  if (fn === "get_rx_suggestions") {
    return { data: [
      { med_key: "dolo 650 mg", name: "Dolo", strength: "650 mg", drug_id: DRUG, uses: 4 },
      { med_key: "pan 40 mg", name: "Pan", strength: "40 mg", drug_id: null, uses: 2 },
    ], error: null };
  }
  if (fn === "get_rx_set_suggestions") return { data: [{ set_id: "s1", name: "Viral fever set", matched_tag: "fever", use_count: 1 }, { set_id: "gone", name: "Other", matched_tag: "x", use_count: 0 }], error: null };
  if (fn === "get_rx_medicine_stats") {
    return { data: [{ med_key: "dolo 650 mg", uses: 4, last_used: null, usual: { morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" } }], error: null };
  }
  return { data: null, error: null };
};

const events = () => rpc.mock.calls.filter((c) => c[0] === "log_erx_event").map((c) => c[1]);
const asked = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).length;
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));

const renderIt = (o: Partial<React.ComponentProps<typeof DiagnosisSuggestions>> = {}) => {
  const onAddLine = vi.fn(() => true as boolean | void);
  const onApplySet = vi.fn();
  const props = { diagnosis: "viral fever", practitionerId: "pr-1", scope: "c|u", medicines: [], sets: [set], onAddLine, onApplySet, ...o };
  const r = render(<DiagnosisSuggestions {...props} />);
  return { onAddLine, onApplySet, r, props };
};

beforeEach(() => {
  erx.enabled = true;
  prac.current = null;
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) => answer(fn));
  mock.current = createTableMock();
  mock.current.client.rpc = rpc;
  clearSuggestionCache();
  clearUsualCache();
});

describe("DiagnosisSuggestions", () => {
  it("offers nothing below three characters", async () => {
    renderIt({ diagnosis: "fe" });
    await new Promise((r) => setTimeout(r, 700));
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("offers the doctor's medicines and sets as chips, adds nothing and logs nothing by itself", async () => {
    const { onAddLine, onApplySet } = renderIt();
    expect(await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByRole("toolbar", { name: "Often prescribed for viral fever" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apply set Viral fever set" })).toBeTruthy();
    // A suggested set the form does not know is not offered.
    expect(screen.queryByText("Other")).toBeNull();
    expect(onAddLine).not.toHaveBeenCalled();
    expect(onApplySet).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  it("accepting a medicine adds one line with the usual dose and logs the accept", async () => {
    const { onAddLine } = renderIt();
    fireEvent.click(await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 }));
    await waitFor(() => expect(onAddLine).toHaveBeenCalledTimes(1));
    expect(onAddLine).toHaveBeenCalledWith({
      name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after", drug_id: DRUG,
    });
    await waitFor(() => expect(events()).toHaveLength(1));
    expect(events()).toEqual([{ _kind: "suggestion_accepted", _ref: { med_key: "dolo 650 mg", context: "diagnosis" } }]);
  });

  it("accepting adds the line at once from the warmed dose, with no request at the tap", async () => {
    const { onAddLine } = renderIt();
    const chip = await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 });
    const before = asked("get_rx_medicine_stats");
    fireEvent.click(chip);
    expect(onAddLine).toHaveBeenCalledTimes(1); // synchronously: nothing can arrive later and overwrite the slip
    expect(asked("get_rx_medicine_stats")).toBe(before);
  });

  it("a medicine chip waits for the usual doses, then shows as a bare line if they never come", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "get_rx_medicine_stats" ? new Promise(() => {}) : answer(fn)));
    const { onAddLine } = renderIt();
    await waitFor(() => expect(asked("get_rx_medicine_stats")).toBe(1), { timeout: 2000 });
    await settle(300);
    expect(screen.queryByRole("button", { name: "Add Dolo 650 mg" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 3000 }));
    expect(onAddLine).toHaveBeenCalledWith({ name: "Dolo", strength: "650 mg", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after", drug_id: DRUG });
  }, 10000);

  it("a medicine without a known usual dose is added as a bare line", async () => {
    const { onAddLine } = renderIt();
    fireEvent.click(await screen.findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 2000 }));
    await waitFor(() => expect(onAddLine).toHaveBeenCalledTimes(1));
    expect(onAddLine).toHaveBeenCalledWith({ name: "Pan", strength: "40 mg", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after" });
  });

  it("a line that did not go in is not logged as accepted", async () => {
    const refuse = vi.fn(() => false as boolean | void);
    renderIt({ onAddLine: refuse });
    fireEvent.click(await screen.findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 2000 }));
    await waitFor(() => expect(refuse).toHaveBeenCalledTimes(1));
    await settle();
    expect(events()).toEqual([]);
    expect(screen.getByRole("button", { name: "Add Pan 40 mg" })).toBeTruthy();
  });

  it("Delete dismisses a chip and logs the rejection with the context", async () => {
    renderIt();
    const chip = await screen.findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 2000 });
    chip.focus();
    fireEvent.keyDown(chip, { key: "Delete" });
    await waitFor(() => expect(events()).toContainEqual({ _kind: "suggestion_rejected", _ref: { med_key: "pan 40 mg", context: "diagnosis" } }));
    expect(screen.queryByRole("button", { name: "Add Pan 40 mg" })).toBeNull();
  });

  it("applies a set on accept and logs set_id; dismissing a set logs the rejection", async () => {
    const { onApplySet } = renderIt();
    const apply = await screen.findByRole("button", { name: "Apply set Viral fever set" }, { timeout: 2000 });
    fireEvent.click(apply);
    expect(onApplySet).toHaveBeenCalledWith(set);
    await waitFor(() => expect(events()).toHaveLength(1));
    expect(events()).toEqual([{ _kind: "suggestion_accepted", _ref: { set_id: "s1", context: "diagnosis" } }]);
  });

  it("dismissing a set logs set_id", async () => {
    renderIt();
    const apply = await screen.findByRole("button", { name: "Apply set Viral fever set" }, { timeout: 2000 });
    apply.focus();
    fireEvent.keyDown(apply, { key: "Backspace" });
    await waitFor(() => expect(events()).toHaveLength(1));
    expect(events()).toEqual([{ _kind: "suggestion_rejected", _ref: { set_id: "s1", context: "diagnosis" } }]);
  });

  it("a dismissed medicine and set stay dismissed when the diagnosis is edited", async () => {
    const { r, props } = renderIt();
    const pan = await screen.findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 2000 });
    pan.focus();
    fireEvent.keyDown(pan, { key: "Delete" });
    const apply = screen.getByRole("button", { name: "Apply set Viral fever set" });
    apply.focus();
    fireEvent.keyDown(apply, { key: "Delete" });
    expect(screen.queryByRole("button", { name: "Add Pan 40 mg" })).toBeNull();
    r.rerender(<DiagnosisSuggestions {...props} diagnosis="viral fever, cough" />);
    await waitFor(() => expect(asked("get_rx_suggestions")).toBe(2), { timeout: 2000 });
    expect(await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Pan 40 mg" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply set Viral fever set" })).toBeNull();
  });

  it("Ctrl+Z restores a dismissed medicine that was dismissed before the diagnosis changed", async () => {
    const { r, props } = renderIt();
    const pan = await screen.findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 2000 });
    pan.focus();
    fireEvent.keyDown(pan, { key: "Delete" });
    r.rerender(<DiagnosisSuggestions {...props} diagnosis="viral fever and cough" />);
    const dolo = await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 });
    expect(screen.queryByRole("button", { name: "Add Pan 40 mg" })).toBeNull();
    dolo.focus();
    fireEvent.keyDown(dolo, { key: "z", ctrlKey: true });
    expect(await screen.findByRole("button", { name: "Add Pan 40 mg" })).toBeTruthy();
  });

  it("the Undo dismissal button brings a dismissed medicine back", async () => {
    renderIt();
    const dolo = await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 });
    dolo.focus();
    fireEvent.keyDown(dolo, { key: "Delete" });
    const pan = await screen.findByRole("button", { name: "Add Pan 40 mg" });
    fireEvent.keyDown(pan, { key: "Delete" });
    fireEvent.click(await screen.findByRole("button", { name: /Undo dismissal of Pan/ }));
    expect(await screen.findByRole("button", { name: "Add Pan 40 mg" })).toBeTruthy();
  });

  it("dismissing the only set moves focus to Undo, and Ctrl+Z brings the set back", async () => {
    renderIt();
    const apply = await screen.findByRole("button", { name: "Apply set Viral fever set" }, { timeout: 2000 });
    apply.focus();
    fireEvent.keyDown(apply, { key: "Delete" });
    const undo = await screen.findByRole("button", { name: "Undo dismissal" });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    fireEvent.keyDown(undo, { key: "z", ctrlKey: true });
    expect(await screen.findByRole("button", { name: "Apply set Viral fever set" })).toBeTruthy();
  });

  it("a set that changed nothing is not logged as accepted", async () => {
    const onApplySet = vi.fn(() => false as boolean | void);
    renderIt({ onApplySet });
    fireEvent.click(await screen.findByRole("button", { name: "Apply set Viral fever set" }, { timeout: 2000 }));
    expect(onApplySet).toHaveBeenCalledTimes(1);
    await settle();
    expect(events()).toEqual([]);
  });

  it("accepting keeps focus on a chip that is still shown when its neighbour was dismissed", async () => {
    const answer3 = (fn: string) => (fn === "get_rx_suggestions"
      ? { data: [
        { med_key: "a a", name: "A", strength: "a", drug_id: null, uses: 5 },
        { med_key: "b b", name: "B", strength: "b", drug_id: null, uses: 4 },
        { med_key: "c c", name: "C", strength: "c", drug_id: null, uses: 3 },
      ], error: null }
      : answer(fn));
    rpc.mockImplementation(async (fn: string) => answer3(fn));
    renderIt();
    const a = await screen.findByRole("button", { name: "Add A a" }, { timeout: 2000 });
    const b = screen.getByRole("button", { name: "Add B b" });
    b.focus();
    fireEvent.keyDown(b, { key: "Delete" });
    const a2 = screen.getByRole("button", { name: "Add A a" });
    a2.focus();
    fireEvent.keyDown(a2, { key: "Enter" });
    expect(a).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add C c" })));
  });

  it("keeps the keyboard user's place after accepting, and Undo takes the last accepted line back", async () => {
    const Parent = () => {
      const [meds, setMeds] = useState<MedicineFormItem[]>([]);
      return (
        <>
          <input placeholder="e.g. Paracetamol" />
          <p data-testid="slip">{meds.map((m) => m.name).join(",")}</p>
          <DiagnosisSuggestions
            diagnosis="viral fever" practitionerId="pr-1" scope="c|u" medicines={meds} sets={[]}
            onAddLine={(l) => { setMeds((p) => [...p, { ...emptyMedicineFormItem(), name: l.name, strength: l.strength }]); return true; }}
            onUndoLine={() => { setMeds((p) => p.slice(0, -1)); return true; }}
            onApplySet={vi.fn()}
          />
        </>
      );
    };
    render(<Parent />);
    const dolo = await screen.findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 2000 });
    dolo.focus();
    fireEvent.keyDown(dolo, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("slip")).toHaveTextContent("Dolo"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add Pan 40 mg" })));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("slip")).toHaveTextContent("Dolo,Pan"));
    // Every chip is gone: the Undo button takes focus, so the announcement and Ctrl+Z are still there.
    const undo = await screen.findByRole("button", { name: "Undo add of Pan 40 mg" });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    fireEvent.keyDown(undo, { key: "z", ctrlKey: true });
    await waitFor(() => expect(screen.getByTestId("slip")).toHaveTextContent(/^Dolo$/));
  });

  it("does not offer a medicine that is already on the slip", async () => {
    renderIt({ medicines: [{ ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg" }] });
    expect(await screen.findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Dolo 650 mg" })).toBeNull();
  });

  it("shows nothing and asks nothing with smart prescribing off", async () => {
    erx.enabled = false;
    const { r } = renderIt();
    await new Promise((res) => setTimeout(res, 700));
    expect(rpc).not.toHaveBeenCalled();
    expect(r.container.innerHTML).toBe("");
  });
});

// The wiring in the real form: PrescriptionsPage -> PrescriptionForm -> DiagnosisSuggestions.
describe("DiagnosisSuggestions in the prescription form", () => {
  const PAT = "22222222-2222-4222-8222-222222222222";
  const DOC_A = "33333333-3333-4333-8333-333333333333";
  const DOC_B = "44444444-4444-4444-8444-444444444444";
  const doctors = [
    { id: DOC_A, display_name: "Dr A", is_active: true },
    { id: DOC_B, display_name: "Dr B", is_active: true },
  ];

  beforeEach(() => {
    mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    mock.current.tables.patient_visits = { data: [], error: null };
    mock.current.tables.prescriptions = { data: [], count: 0, error: null };
    mock.current.tables.rx_sets = {
      data: [{
        id: "s1", practitioner_id: null, name: "Viral fever set", diagnosis_tags: ["fever"], use_count: 1,
        payload: { medicines: [{ name: "Cetirizine", strength: "10 mg", morning: 0, afternoon: 0, evening: 1, durationDays: 3, food: "after" }] },
      }],
      error: null,
    };
  });

  const openForm = async () => {
    render(<MemoryRouter initialEntries={[`/admin/prescriptions?new=1&patient=${PAT}`]}><PrescriptionsPage /></MemoryRouter>);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient/ })).toHaveTextContent("Aaryan"));
    return dialog;
  };
  const names = (dialog: HTMLElement) => within(dialog).getAllByPlaceholderText("e.g. Paracetamol").map((i) => (i as HTMLInputElement).value);
  const typeDiagnosis = (dialog: HTMLElement, v: string) => fireEvent.change(within(dialog).getByLabelText("Diagnosis"), { target: { value: v } });

  it("offers chips for the typed diagnosis; accepting adds one line with the usual dose and keeps the other rows", async () => {
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Paracetamol"), { target: { value: "Crocin" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 500 mg"), { target: { value: "500 mg" } });
    typeDiagnosis(dialog, "viral fever");
    // Nothing is added by itself.
    expect(names(dialog)).toEqual(["Crocin"]);
    const chip = await within(dialog).findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 3000 });
    expect(names(dialog)).toEqual(["Crocin"]);
    fireEvent.click(chip);
    await waitFor(() => expect(names(dialog)).toEqual(["Crocin", "Dolo"]));
    expect(within(dialog).getAllByPlaceholderText("e.g. 5").map((i) => (i as HTMLInputElement).value)).toContain("5");
    expect(within(dialog).queryByRole("button", { name: "Add Dolo 650 mg" })).toBeNull();
    await waitFor(() => expect(events()).toEqual([{ _kind: "suggestion_accepted", _ref: { med_key: "dolo 650 mg", context: "diagnosis" } }]));
  });

  it("Ctrl+Z takes an accepted medicine off the slip again", async () => {
    const dialog = await openForm();
    typeDiagnosis(dialog, "viral fever");
    const pan = await within(dialog).findByRole("button", { name: "Add Pan 40 mg" }, { timeout: 3000 });
    pan.focus();
    fireEvent.keyDown(pan, { key: "Enter" });
    await waitFor(() => expect(names(dialog)).toContain("Pan"));
    const dolo = await within(dialog).findByRole("button", { name: "Add Dolo 650 mg" });
    dolo.focus();
    fireEvent.keyDown(dolo, { key: "Z", ctrlKey: true });
    await waitFor(() => expect(names(dialog)).not.toContain("Pan"));
  });

  it("applies a suggested set", async () => {
    const dialog = await openForm();
    typeDiagnosis(dialog, "viral fever");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Apply set Viral fever set" }, { timeout: 3000 }));
    await waitFor(() => expect(names(dialog)).toContain("Cetirizine"));
  });

  it("shows nothing and asks nothing with smart prescribing off", async () => {
    erx.enabled = false;
    render(<MemoryRouter initialEntries={["/admin/prescriptions"]}><PrescriptionsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    const dialog = await screen.findByRole("dialog");
    typeDiagnosis(dialog, "viral fever");
    await settle(900);
    expect(rpc.mock.calls.filter((c) => /suggestions|medicine_stats/.test(String(c[0])))).toEqual([]);
    expect(within(dialog).queryByText(/Often prescribed/)).toBeNull();
  });

  it("asks nothing in a team clinic until the prescribing doctor is chosen", async () => {
    prac.current = { isMulti: true, active: doctors, bookable: doctors, practitioners: doctors, byId: (id: string | null) => doctors.find((d) => d.id === id) };
    const dialog = await openForm();
    expect(within(dialog).getByRole("combobox", { name: "Prescribing doctor" })).toBeTruthy();
    typeDiagnosis(dialog, "viral fever");
    await settle(900);
    expect(asked("get_rx_suggestions")).toBe(0);
    expect(within(dialog).queryByRole("toolbar", { name: /Often prescribed/ })).toBeNull();
  });

  it("asks for the chosen doctor's own medicines once the prescribing doctor is picked", async () => {
    prac.current = { isMulti: true, active: doctors, bookable: doctors, practitioners: doctors, byId: (id: string | null) => doctors.find((d) => d.id === id) };
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Prescribing doctor" }));
    fireEvent.click(await screen.findByRole("option", { name: /Dr B/ }));
    typeDiagnosis(dialog, "viral fever");
    expect(await within(dialog).findByRole("button", { name: "Add Dolo 650 mg" }, { timeout: 3000 })).toBeTruthy();
    for (const fn of ["get_rx_suggestions", "get_rx_set_suggestions", "get_rx_medicine_stats"]) {
      const calls = rpc.mock.calls.filter((c) => c[0] === fn);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => c[1]._practitioner_id === DOC_B)).toBe(true);
    }
  });
});
