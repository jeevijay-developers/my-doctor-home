/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { createTableMock } from "@/test/tableMock";
import { emptyMedicineFormItem, fromMedicineItems, type MedicineFormItem } from "../rxShared";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import PreviousRxPanel from "./PreviousRxPanel";
import PrescriptionsPage from "../../PrescriptionsPage";
import { MemoryRouter } from "react-router-dom";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));

const prac = vi.hoisted(() => ({ current: null as any, mine: null as string | null }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: false, role: "owner", myPractitionerId: prac.mine }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => prac.current ?? { isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined },
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const dolo: MedicineItem = { name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" };
const pan: MedicineItem = { name: "Pan", strength: "40 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 7, food: "before" };
const rxRow = (id: string, date: string, medicines: MedicineItem[], o: Record<string, unknown> = {}) => ({
  id, date, diagnosis: "Viral fever", medicines, advice: "Rest", diet_advice: null, lifestyle_advice: null, practitioner_id: null, ...o,
});
const formRows = (items: MedicineItem[]): MedicineFormItem[] => fromMedicineItems(items);

const renderPanel = (props: Partial<React.ComponentProps<typeof PreviousRxPanel>> = {}) => {
  const onCopyLine = vi.fn();
  const onRepeat = vi.fn();
  const utils = render(
    <PreviousRxPanel patientId="p1" practitionerId={null} medicines={[]} onCopyLine={onCopyLine} onRepeat={onRepeat} {...props} />,
  );
  return { onCopyLine, onRepeat, ...utils };
};
const open = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Previous prescriptions/ }));
};

describe("PreviousRxPanel", () => {
  beforeEach(() => {
    erx.enabled = true;
    mock.current = createTableMock();
    mock.current.tables.prescriptions = { data: [rxRow("r1", "2026-12-20", [dolo, pan]), rxRow("r2", "2026-12-01", [pan], { diagnosis: "Acidity" })] };
  });

  it("lists the previous prescriptions with date, diagnosis and medicine names", async () => {
    renderPanel();
    await open();
    expect(screen.getByText(/Viral fever/)).toBeTruthy();
    expect(screen.getByText(/Acidity/)).toBeTruthy();
    expect(screen.getAllByText(/Dolo 650 mg/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Repeat this prescription/ })).toHaveLength(2);
  });

  it("asks for at most five prescriptions", async () => {
    renderPanel();
    await open();
    const q = mock.current.opsOf("prescriptions")[0];
    expect(mock.current.hasOp(q, "limit", 5)).toBe(true);
  });

  it("copies a single line", async () => {
    const { onCopyLine } = renderPanel();
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: /Copy line Dolo 650 mg/ })[0]);
    expect(onCopyLine).toHaveBeenCalledWith(dolo);
  });

  it("repeats a prescription straight away when the form has no lines", async () => {
    const { onRepeat } = renderPanel({ medicines: [emptyMedicineFormItem()] });
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: /Repeat this prescription/ })[0]);
    expect(onRepeat).toHaveBeenCalledTimes(1);
    expect(onRepeat.mock.calls[0][0]).toMatchObject({ id: "r1", diagnosis: "Viral fever" });
    expect(screen.queryByText(/Replace the medicines/)).toBeNull();
  });

  it("asks before replacing medicines already on the form, and keeps them when declined", async () => {
    const { onRepeat } = renderPanel({ medicines: formRows([pan]) });
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: /Repeat this prescription/ })[0]);
    expect(onRepeat).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Keep mine" }));
    expect(onRepeat).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: /Repeat this prescription/ })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    expect(onRepeat).toHaveBeenCalledTimes(1);
  });

  it("after repeating shows what changed compared with that prescription", async () => {
    const view = renderPanel({ medicines: [] });
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: /Repeat this prescription/ })[0]);
    // The form now holds the repeated lines: nothing has changed yet.
    view.rerender(<PreviousRxPanel patientId="p1" practitionerId={null} medicines={formRows([dolo, pan])} onCopyLine={vi.fn()} onRepeat={vi.fn()} />);
    expect(await screen.findByText(/No changes since last time/)).toBeTruthy();
    // The doctor then drops Pan, lengthens Dolo and adds Azee.
    const azee: MedicineItem = { ...dolo, name: "Azee", strength: "500 mg" };
    view.rerender(<PreviousRxPanel patientId="p1" practitionerId={null} medicines={formRows([{ ...dolo, durationDays: 7 }, azee])} onCopyLine={vi.fn()} onRepeat={vi.fn()} />);
    const box = screen.getByRole("region", { name: "Changes since last time" });
    expect(within(box).getByText(/Added/).parentElement?.textContent).toContain("Azee");
    expect(within(box).getByText(/Removed/).parentElement?.textContent).toContain("Pan");
    expect(within(box).getByText(/Changed/).parentElement?.textContent).toContain("Dolo");
  });

  it("shows an instruction, so a once-a-week line never reads as daily", async () => {
    const weekly: MedicineItem = { ...dolo, name: "Methotrexate", strength: "7.5 mg", instruction: "Once a week only" };
    mock.current.tables.prescriptions = { data: [rxRow("r1", "2026-12-20", [weekly])] };
    renderPanel();
    await open();
    expect(screen.getByText(/Once a week only/)).toBeTruthy();
  });

  it("shows an edited instruction in the changes, not two identical texts", async () => {
    const plain: MedicineItem = { ...dolo, name: "Methotrexate", strength: "7.5 mg" };
    mock.current.tables.prescriptions = { data: [rxRow("r1", "2026-12-20", [plain])] };
    const view = renderPanel({ medicines: [] });
    await open();
    fireEvent.click(screen.getByRole("button", { name: /Repeat this prescription/ }));
    view.rerender(<PreviousRxPanel patientId="p1" practitionerId={null} medicines={formRows([{ ...plain, instruction: "Once a week only" }])} onCopyLine={vi.fn()} onRepeat={vi.fn()} />);
    const box = screen.getByRole("region", { name: "Changes since last time" });
    expect(within(box).getByText(/Changed/).parentElement?.textContent).toContain("Once a week only");
  });

  it("shows the free-text medications of an older prescription instead of 'No medicines'", async () => {
    mock.current.tables.prescriptions = { data: [rxRow("r1", "2019-01-02", [], { medications: "Tab Dolo 650 x 5 days" })] };
    renderPanel();
    await open();
    expect(screen.getByText("Tab Dolo 650 x 5 days")).toBeTruthy();
    expect(screen.queryByText("No medicines")).toBeNull();
  });

  it("keeps the changes box when only the prescribing doctor changes, and drops it for another patient", async () => {
    const view = renderPanel({ medicines: [] });
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: /Repeat this prescription/ })[0]);
    view.rerender(<PreviousRxPanel patientId="p1" practitionerId="d2" medicines={formRows([dolo, pan])} onCopyLine={vi.fn()} onRepeat={vi.fn()} />);
    expect(await screen.findByText(/No changes since last time/)).toBeTruthy();
    view.rerender(<PreviousRxPanel patientId="p2" practitionerId="d2" medicines={formRows([dolo, pan])} onCopyLine={vi.fn()} onRepeat={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText(/No changes since last time/)).toBeNull());
  });

  it("offers no copy or repeat when the template has no medicines section", async () => {
    renderPanel({ canCopy: false });
    await open();
    expect(screen.queryByRole("button", { name: /Repeat this prescription/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy line/ })).toBeNull();
  });

  it("shows nothing without a patient, or when there are no earlier prescriptions", async () => {
    const { container, rerender } = renderPanel({ patientId: "" });
    expect(container.textContent).toBe("");
    mock.current.tables.prescriptions = { data: [] };
    rerender(<PreviousRxPanel patientId="p2" practitionerId={null} medicines={[]} onCopyLine={vi.fn()} onRepeat={vi.fn()} />);
    await waitFor(() => expect(mock.current.opsOf("prescriptions").length).toBeGreaterThan(0));
    expect(container.textContent).toBe("");
  });

  it("is absent and asks the database nothing when erx is off", async () => {
    erx.enabled = false;
    const { container } = renderPanel();
    await Promise.resolve();
    expect(container.textContent).toBe("");
    expect(mock.current.opsOf("prescriptions")).toHaveLength(0);
  });
});

describe("PrescriptionForm with the previous prescriptions panel", () => {
  const PAT = "22222222-2222-4222-8222-222222222222";
  const savedRows = () =>
    mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));
  const save = async (dialog: HTMLElement) => {
    fireEvent.click(await within(dialog).findByRole("button", { name: /save prescription/i }));
    await waitFor(() => expect(savedRows()).toHaveLength(1));
    return savedRows()[0];
  };
  const openForm = async () => {
    render(<MemoryRouter initialEntries={[`/admin/prescriptions?new=1&patient=${PAT}`]}><PrescriptionsPage /></MemoryRouter>);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("button", { name: /Previous prescriptions/ });
    fireEvent.click(within(dialog).getByRole("button", { name: /Previous prescriptions/ }));
    return dialog;
  };
  const names = (row: any) => (row.medicines as MedicineItem[]).map((m) => m.name);

  beforeEach(() => {
    vi.clearAllMocks();
    erx.enabled = true;
    prac.current = null;
    prac.mine = null;
    mock.current = createTableMock();
    mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    mock.current.tables.patient_visits = { data: [], error: null };
    mock.current.tables.prescriptions = (ops: any[]) => {
      if (ops.some((o) => o[0] === "insert")) return { data: { id: "new", patient_id: PAT, patient_name: "Aaryan", date: "2026-12-25", medicines: [] }, error: null };
      if (ops.some((o) => o[0] === "eq" && o[1] === "patient_id")) {
        return { data: [rxRow("r1", "2026-12-20", [dolo], { diagnosis: "Viral fever", advice: "Rest" }), rxRow("r2", "2026-12-01", [pan], { diagnosis: "Acidity", advice: null })], error: null };
      }
      return { data: [], count: 0, error: null };
    };
  });

  it("Copy line puts the medicine on the prescription that is saved", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy line Pan 40 mg" }));
    expect(names(await save(dialog))).toEqual(["Pan"]);
  });

  it("Repeat replaces the lines after asking, fills empty diagnosis and advice, and keeps what was typed", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy line Pan 40 mg" }));
    fireEvent.change(within(dialog).getByLabelText(/Diagnosis/), { target: { value: "My own diagnosis" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 20 Dec 2026/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    expect(await within(dialog).findByRole("region", { name: "Changes since last time" })).toBeTruthy();
    const row = await save(dialog);
    expect(names(row)).toEqual(["Dolo"]);
    expect(row.diagnosis).toBe("My own diagnosis");
    expect(row.advice).toBe("Rest");
  });

  it("Repeat fills an empty diagnosis", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 20 Dec 2026/ }));
    const row = await save(dialog);
    expect(row).toMatchObject({ diagnosis: "Viral fever", advice: "Rest" });
    expect(names(row)).toEqual(["Dolo"]);
  });

  it("changing the patient takes the copied lines and text off the form", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 20 Dec 2026/ }));
    await within(dialog).findByRole("region", { name: "Changes since last time" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy line Pan 40 mg" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /clear patient/i }));
    fireEvent.change(await within(dialog).findByLabelText(/patient name/i), { target: { value: "Someone Else" } });
    const row = await save(dialog);
    expect(row.medicines).toEqual([]);
    expect(row.diagnosis ?? null).toBeNull();
    expect(row).not.toHaveProperty("advice");
  });

  it("a second Repeat replaces the first one's diagnosis and advice, but keeps typed text", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 20 Dec 2026/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 1 Dec 2026/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    const row = await save(dialog);
    expect(names(row)).toEqual(["Pan"]);
    expect(row.diagnosis).toBe("Acidity");
    // The second prescription has no advice, so the first one's advice is gone too.
    expect(row).not.toHaveProperty("advice");
  });

  it("a second Repeat does not overwrite a diagnosis the doctor typed", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 20 Dec 2026/ }));
    fireEvent.change(within(dialog).getByLabelText(/Diagnosis/), { target: { value: "Viral fever, with rash" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 1 Dec 2026/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    expect((await save(dialog)).diagnosis).toBe("Viral fever, with rash");
  });

  it("changing the patient also removes copied lines and text that were edited afterwards", async () => {
    const dialog = await openForm();
    fireEvent.click(within(dialog).getByRole("button", { name: /Repeat this prescription from 20 Dec 2026/ }));
    fireEvent.change(within(dialog).getByLabelText(/Diagnosis/), { target: { value: "Viral fever, edited" } });
    fireEvent.change(await within(dialog).findByDisplayValue("650 mg"), { target: { value: "500 mg" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /clear patient/i }));
    fireEvent.change(await within(dialog).findByLabelText(/patient name/i), { target: { value: "Someone Else" } });
    const row = await save(dialog);
    expect(row.medicines).toEqual([]);
    expect(row.diagnosis ?? null).toBeNull();
  });

  it("in a multi-doctor clinic lists the selected doctor's prescriptions first, names the doctors, and reorders on a change", async () => {
    const own = { id: "pr-own", user_id: "doc-1", display_name: "Test", is_active: true, is_bookable: true, is_primary: true };
    const vik = { id: "pr-vik", user_id: "u-vik", display_name: "Vikram Mehta", is_active: true, is_bookable: true, is_primary: false };
    const map = new Map([own, vik].map((p) => [p.id, p]));
    prac.mine = "pr-own";
    prac.current = {
      practitioners: [own, vik], active: [own, vik], bookable: [own, vik], primary: own, access: { enabled: true }, isMulti: true,
      loading: false, refetch: vi.fn(), byId: (id: string | null | undefined) => (id ? map.get(id) : undefined),
    };
    mock.current.tables.prescriptions = (ops: any[]) => {
      if (ops.some((o) => o[0] === "eq" && o[1] === "patient_id")) {
        return { data: [
          rxRow("v1", "2026-12-22", [pan], { practitioner_id: "pr-vik", diagnosis: "By Vikram" }),
          rxRow("o1", "2026-12-10", [dolo], { practitioner_id: "pr-own", diagnosis: "By owner" }),
        ], error: null };
      }
      return { data: [], count: 0, error: null };
    };
    const dialog = await openForm();
    const order = () => within(dialog).getAllByRole("button", { name: /Repeat this prescription from/ }).map((b) => b.getAttribute("aria-label"));
    expect(order()).toEqual(["Repeat this prescription from 10 Dec 2026", "Repeat this prescription from 22 Dec 2026"]);
    expect(within(dialog).getByText(/Dr\. Vikram Mehta/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Prescribing doctor" }));
    fireEvent.click(await screen.findByRole("option", { name: /Vikram Mehta/ }));
    await waitFor(() => expect(order()).toEqual(["Repeat this prescription from 22 Dec 2026", "Repeat this prescription from 10 Dec 2026"]));
  });

  it("is absent with smart prescribing off", async () => {
    erx.enabled = false;
    render(<MemoryRouter initialEntries={["/admin/prescriptions"]}><PrescriptionsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("combobox", { name: /patient/i }));
    fireEvent.click(await screen.findByRole("option", { name: "Aaryan (8871876376)" }, { timeout: 4000 }));
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient/ })).toHaveTextContent("Aaryan"));
    expect(within(dialog).queryByRole("button", { name: /Previous prescriptions/ })).toBeNull();
    const asked = mock.current.opsOf("prescriptions").some((q: any) => mock.current.hasOp(q, "eq", "patient_id", PAT));
    expect(asked).toBe(false);
  });
});
