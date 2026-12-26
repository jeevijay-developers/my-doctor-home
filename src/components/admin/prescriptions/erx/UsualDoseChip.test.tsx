/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrescriptionsPage from "../../PrescriptionsPage";
import { createTableMock } from "@/test/tableMock";
import { useState } from "react";
import { RecentMedicineChips, UsualDoseChip } from "./UsualDoseChip";
import { MedicinesEditor } from "../MedicinesEditor";
import { clearUsualCache } from "@/lib/rx/usual";
import { emptyMedicineFormItem, type MedicineFormItem } from "../rxShared";

const m = vi.hoisted(() => ({ rpc: vi.fn(), page: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return m.page?.client ?? { rpc: m.rpc }; } }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: false }) }));
const who = vi.hoisted(() => ({ clinic: "doc-1", role: "owner", practitioner: null as string | null, multi: false, loading: false }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({
    profile: { id: who.clinic, full_name: "Dr Test", clinic_name: "Test Clinic" }, role: who.role, myPractitionerId: who.practitioner,
    authUserId: `u-${who.role}`, can: () => true, isStaff: who.role === "staff",
  }),
}));
const DOC_A = "33333333-3333-4333-8333-333333333333";
const DOC_B = "44444444-4444-4444-8444-444444444444";
const doctors = [{ id: DOC_A, display_name: "Dr A", is_active: true }, { id: DOC_B, display_name: "Dr B", is_active: true }];
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({
    isMulti: who.multi, loading: who.loading, active: who.multi ? doctors : [], bookable: who.multi ? doctors : [],
    practitioners: who.multi ? doctors : [], byId: (id: string | null) => doctors.find((d) => d.id === id),
  }),
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const USUAL = { morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" };
const LABEL = "Usual: 1-0-1 x 5 days, after food";

const rpcs = (usual: unknown = USUAL) => {
  m.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === "get_rx_medicine_stats") {
      const keys = args._keys as string[];
      return { data: keys.map((k) => ({ med_key: k, uses: 3, last_used: "2026-12-20", usual })), error: null };
    }
    if (fn === "get_recent_medicines") {
      return { data: [{ med_key: "dolo 650 mg", name: "Dolo", strength: "650 mg", drug_id: null, uses: 5, last_used: "2026-12-20", score: 7 }], error: null };
    }
    return { data: null, error: null };
  });
};

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const logged = () => m.rpc.mock.calls.filter((c) => c[0] === "log_erx_event");

const Harness = ({ start, spy }: { start?: Partial<MedicineFormItem>; spy?: (p: Partial<MedicineFormItem>) => void }) => {
  const [item, setItem] = useState<MedicineFormItem>({ ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg", ...start });
  return (
    <>
      <UsualDoseChip item={item} practitionerId="pr-1" scope="s1" onApply={(p) => { spy?.(p); setItem({ ...item, ...p }); }} />
      <output aria-label="days">{item.durationDays}</output>
    </>
  );
};

describe("UsualDoseChip", () => {
  beforeEach(() => { who.clinic = "doc-1"; who.role = "owner"; who.practitioner = null; who.multi = false; who.loading = false; erx.enabled = true; m.rpc.mockReset(); clearUsualCache(); vi.useFakeTimers(); rpcs(); });
  afterEach(() => vi.useRealTimers());

  it("shows the usual dose as one chip", async () => {
    render(<Harness />);
    await settle();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: LABEL })).toBeInTheDocument();
    expect(m.rpc).toHaveBeenCalledWith("get_rx_medicine_stats", { _practitioner_id: "pr-1", _keys: ["dolo 650 mg"] });
  });

  it("applies the dose, logs the acceptance, and goes away once everything is filled", async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: LABEL }));
    expect(spy).toHaveBeenCalledWith({ morning: true, afternoon: false, evening: true, durationDays: "5" });
    expect(logged()).toEqual([["log_erx_event", { _kind: "suggestion_accepted", _ref: { med_key: "dolo 650 mg", context: "usual" } }]]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not overwrite a field the doctor already filled in", async () => {
    const spy = vi.fn();
    render(<Harness start={{ durationDays: "7" }} spy={spy} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1" }));
    expect(spy.mock.calls[0][0]).toEqual({ morning: true, afternoon: false, evening: true });
    expect(screen.getByLabelText("days")).toHaveTextContent("7");
  });

  it("applies nothing from the dose kind when the doctor already chose one", async () => {
    const spy = vi.fn();
    render(<Harness start={{ sos: true }} spy={spy} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Usual: 5 days" }));
    expect(spy.mock.calls[0][0]).toEqual({ durationDays: "5" });
  });

  it("shows nothing when there is no usual dose, no strength, or the dose is already all filled", async () => {
    rpcs(null);
    const { unmount } = render(<Harness />);
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    rpcs();
    clearUsualCache();
    m.rpc.mockClear();
    const b = render(<Harness start={{ strength: "" }} />);
    await settle();
    expect(m.rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
    b.unmount();
    render(<Harness start={{ morning: true, evening: true, durationDays: "5" }} />);
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is hidden and asks for nothing with erx off", async () => {
    erx.enabled = false;
    render(<Harness />);
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe("RecentMedicineChips", () => {
  beforeEach(() => { who.clinic = "doc-1"; who.role = "owner"; who.practitioner = null; who.multi = false; who.loading = false; erx.enabled = true; m.rpc.mockReset(); clearUsualCache(); vi.useFakeTimers(); rpcs(); });
  afterEach(() => vi.useRealTimers());

  it("offers recent medicines when the list is empty and adds one with its usual dose", async () => {
    const onAdd = vi.fn((_line: MedicineFormItem, _drugId: string | null) => true);
    render(<RecentMedicineChips items={[emptyMedicineFormItem()]} practitionerId={null} scope="s1" onAdd={onAdd} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add Dolo 650 mg" }));
    await settle();
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: "Dolo", strength: "650 mg", morning: true, evening: true, durationDays: "5", saved: false });
    expect(logged()).toEqual([["log_erx_event", { _kind: "suggestion_accepted", _ref: { med_key: "dolo 650 mg", context: "recent" } }]]);
  });

  it("logs nothing when the line was not added, and a double tap adds once", async () => {
    const onAdd = vi.fn(() => false);
    render(<RecentMedicineChips items={[emptyMedicineFormItem()]} practitionerId={null} scope="s1" onAdd={onAdd} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add Dolo 650 mg" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Dolo 650 mg" }));
    await settle();
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual([]);
  });

  it("is absent when a medicine is already on the list, and with erx off (no request at all)", async () => {
    render(<RecentMedicineChips items={[{ ...emptyMedicineFormItem(), name: "Pan" }]} practitionerId={null} scope="s1" onAdd={vi.fn()} />);
    await settle();
    expect(screen.queryByRole("region", { name: "Recent medicines" })).toBeNull();
    expect(m.rpc).not.toHaveBeenCalled();
    erx.enabled = false;
    render(<RecentMedicineChips items={[emptyMedicineFormItem()]} practitionerId={null} scope="s1" onAdd={vi.fn()} />);
    await settle();
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe("MedicinesEditor with usual doses", () => {
  beforeEach(() => { who.clinic = "doc-1"; who.role = "owner"; who.practitioner = null; who.multi = false; who.loading = false; erx.enabled = true; m.rpc.mockReset(); clearUsualCache(); vi.useFakeTimers(); rpcs(); });
  afterEach(() => vi.useRealTimers());

  const Editor = () => {
    const [items, setItems] = useState<MedicineFormItem[]>([]);
    return (<><MedicinesEditor items={items} onChange={setItems} /><output aria-label="rows">{JSON.stringify(items.map((i) => [i.name, i.durationDays]))}</output></>);
  };

  it("a recent chip fills the empty list and the row then offers no usual chip for what it filled", async () => {
    render(<Editor />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add Dolo 650 mg" }));
    await settle();
    expect(screen.getByLabelText("rows")).toHaveTextContent('[["Dolo","5"]]');
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
    expect(screen.queryByRole("region", { name: "Recent medicines" })).toBeNull();
  });

  it("with erx off no recent chips appear and no request is made", async () => {
    erx.enabled = false;
    render(<Editor />);
    await settle();
    expect(m.rpc).not.toHaveBeenCalledWith("get_recent_medicines", expect.anything());
    expect(screen.queryByRole("region", { name: "Recent medicines" })).toBeNull();
  });

  const named = (extra: Partial<MedicineFormItem> = {}): MedicineFormItem => ({ ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg", ...extra });
  const Rows = ({ start, practitionerId }: { start: MedicineFormItem[]; practitionerId?: string | null }) => {
    const [items, setItems] = useState<MedicineFormItem[]>(start);
    return (<><MedicinesEditor items={items} onChange={setItems} practitionerId={practitionerId} />
      <output aria-label="state">{JSON.stringify(items.map((i) => [i.morning, i.afternoon, i.evening, i.durationDays, i.food]))}</output></>);
  };
  const statsCalls = () => m.rpc.mock.calls.filter((c) => c[0] === "get_rx_medicine_stats");

  it("a named row shows the chip; applying it fills the times and keeps the typed duration", async () => {
    render(<Rows start={[named({ durationDays: "7" })]} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[true,false,true,"7","after"]]');
    expect(logged()).toEqual([["log_erx_event", { _kind: "suggestion_accepted", _ref: { med_key: "dolo 650 mg", context: "usual" } }]]);
  });

  it("with erx off a named row shows no chip and asks for no statistics", async () => {
    erx.enabled = false;
    render(<Rows start={[named()]} />);
    await settle();
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
    expect(statsCalls()).toEqual([]);
  });

  it("an After Food tap made on purpose is not undone by a before-food usual dose", async () => {
    rpcs({ ...USUAL, food: "before" });
    render(<Rows start={[named()]} />);
    await settle();
    expect(screen.getByRole("button", { name: "Usual: 1-0-1 x 5 days, before food" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "After Food" }));
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1, 5 days" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[true,false,true,"5","after"]]');
  });

  it("the chip does not promise after food on a Before Food row", async () => {
    render(<Rows start={[named()]} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Before Food" }));
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1 x 5 days" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[true,false,true,"5","before"]]');
  });

  it("a complete line that arrives from outside keeps its food against a before-food usual dose", async () => {
    rpcs({ ...USUAL, food: "before" });
    render(<Rows start={[named({ durationDays: "7", saved: false })]} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[true,false,true,"7","after"]]');
  });

  it("offers no duration on a one-time line", async () => {
    render(<Rows start={[named({ stat: true })]} />);
    await settle();
    expect(screen.queryByRole("button", { name: /^Usual/ })).toBeNull();
  });

  it("a time switched on and off again counts as touched", async () => {
    render(<Rows start={[named()]} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Afternoon" }));
    fireEvent.click(screen.getByRole("button", { name: "Afternoon" }));
    fireEvent.click(screen.getByRole("button", { name: "Usual: 5 days" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[false,false,false,"5","after"]]');
  });

  it("asks for the doctor the caller picked, and a doctor login for its own history", async () => {
    who.multi = true;
    render(<Rows start={[named()]} practitionerId="pr-a" />);
    await settle();
    expect((statsCalls()[0] as unknown[])[1]).toMatchObject({ _practitioner_id: "pr-a" });
    cleanup();
    clearUsualCache();
    m.rpc.mockClear();
    who.role = "doctor";
    who.practitioner = "pr-me";
    render(<Rows start={[named()]} />);
    await settle();
    expect((statsCalls()[0] as unknown[])[1]).toMatchObject({ _practitioner_id: "pr-me" });
  });

  it("in a multi-doctor clinic an owner or reception login with no doctor picked gets no suggestion", async () => {
    who.multi = true;
    for (const role of ["owner", "reception"]) {
      who.role = role;
      const r = render(<Rows start={[named()]} />);
      await settle();
      expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
      expect(screen.queryByRole("region", { name: "Recent medicines" })).toBeNull();
      r.unmount();
    }
    expect(m.rpc.mock.calls.filter((c) => c[0] === "get_rx_medicine_stats" || c[0] === "get_recent_medicines")).toEqual([]);
  });

  it("removing another row does not hand its touched fields to this medicine", async () => {
    rpcs({ ...USUAL, food: "before" });
    const two = [named({ name: "Crocin", strength: "500 mg", durationDays: "7" }), named({ durationDays: "7" })];
    render(<Rows start={two} />);
    await settle();
    // Medicine 2: After Food chosen on purpose. Its chip now speaks only for what it will fill.
    fireEvent.click(screen.getAllByRole("button", { name: "After Food" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Remove medicine 1" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[true,false,true,"7","after"]]');
  });

  it("the chip names only what a tap will fill", async () => {
    render(<Rows start={[named({ morning: true, durationDays: "" })]} />);
    await settle();
    expect(screen.getByRole("button", { name: "Usual: 5 days" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
  });

  it("a stored After Food line, opened again, keeps its food against a before-food usual dose", async () => {
    rpcs({ ...USUAL, food: "before" });
    render(<Rows start={[named({ durationDays: "7", saved: true })]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit medicine 1" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Usual: 1-0-1" }));
    expect(screen.getByLabelText("state")).toHaveTextContent('[[true,false,true,"7","after"]]');
  });

  it("while the doctors list is loading an owner gets no suggestion and no request", async () => {
    who.loading = true;
    render(<Rows start={[named()]} />);
    await settle();
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
    expect(m.rpc.mock.calls.filter((c) => c[0] === "get_rx_medicine_stats" || c[0] === "get_recent_medicines")).toEqual([]);
  });

  it("another clinic in the same tab asks again and never sees the first clinic's doses", async () => {
    const a = render(<Rows start={[named()]} />);
    await settle();
    expect(screen.getByRole("button", { name: LABEL })).toBeInTheDocument();
    a.unmount();
    rpcs(null);
    who.clinic = "doc-2";
    render(<Rows start={[named()]} />);
    await settle();
    expect(statsCalls()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
  });
});

describe("PrescriptionsPage wiring: usual doses follow the prescribing doctor", () => {
  const APPT = "11111111-1111-4111-8111-111111111111";
  const PAT = "22222222-2222-4222-8222-222222222222";
  const recentCalls = () => m.page.rpc.mock.calls.filter((c: any[]) => c[0] === "get_recent_medicines").map((c: any[]) => c[1]._practitioner_id);
  beforeEach(() => {
    who.clinic = "doc-1"; who.practitioner = null; who.multi = true; who.loading = false; erx.enabled = true;
    clearUsualCache();
    m.page = createTableMock();
    m.page.tables.appointments = {
      data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", patient_age: 34, patient_weight: 62.5, practitioner_id: DOC_B, appointment_type: "online" },
      error: null,
    };
    m.page.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    m.page.tables.patient_visits = { data: [], error: null };
    m.page.tables.prescriptions = { data: [], count: 0, error: null };
    m.page.rpcs.get_recent_medicines = () => [
      { med_key: "dolo 650 mg", name: "Dolo", strength: "650 mg", drug_id: null, uses: 5, last_used: "2026-12-20", score: 7 },
    ];
  });
  afterEach(() => { cleanup(); m.page = null; who.multi = false; });

  it.each(["owner", "staff"])("%s gets the picked doctor's history, and another pick asks again", async (role) => {
    who.role = role;
    render(<MemoryRouter initialEntries={[`/admin/prescriptions?new=1&appointment=${APPT}`]}><PrescriptionsPage /></MemoryRouter>);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Taken from the appointment");
    await waitFor(() => expect(recentCalls()).toContain(DOC_B));
    expect(recentCalls()).not.toContain(null);
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Prescribing doctor" }));
    fireEvent.click(await screen.findByRole("option", { name: /Dr A/ }));
    await waitFor(() => expect(recentCalls()).toContain(DOC_A));
  });
});
