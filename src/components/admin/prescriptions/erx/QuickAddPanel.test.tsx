/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrescriptionsPage from "../../PrescriptionsPage";
import { useRxSets } from "./useRxSets";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";
import QuickAddPanel from "./QuickAddPanel";
import type { RxSetsApi } from "./useRxSets";
import { emptyMedicineFormItem, type MedicineFormItem } from "../rxShared";
import type { RxFavorite, RxSet } from "@/lib/rx/sets";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const who = vi.hoisted(() => ({ current: { isStaff: false, role: "owner", myPractitionerId: "pr-1" as string | null } }));
const prac = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, ...who.current }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => prac.current ?? { isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined },
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const fav: RxFavorite = {
  id: "f1", practitioner_id: null, label: "Dolo 650", use_count: 3,
  line: { name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" },
};
const set: RxSet = {
  id: "s1", practitioner_id: null, name: "Viral fever", diagnosis_tags: ["fever", "viral"], use_count: 1,
  payload: { medicines: [fav.line], advice: "Rest" },
};
const filled: MedicineFormItem = { ...emptyMedicineFormItem(), name: "Pan", strength: "40 mg", durationDays: "5", morning: true };
const form = { date: "2026-12-24", advice: "Drink water", diet_advice: "", lifestyle_advice: "", follow_up_date: "2026-12-31" };

const makeApi = (o: Partial<RxSetsApi> = {}): RxSetsApi => ({
  favorites: [fav], sets: [set], loading: false, canWrite: true, canClinicWide: true, practitionerId: "pr-1",
  canDelete: () => true,
  addFavorite: vi.fn(async () => null), addSet: vi.fn(async () => null),
  removeFavorite: vi.fn(async () => null), removeSet: vi.fn(async () => null), markUsed: vi.fn(),
  ...o,
});

const renderPanel = (api: RxSetsApi, extra: Partial<React.ComponentProps<typeof QuickAddPanel>> = {}) => {
  const onAddFavorite = vi.fn();
  const onApplySet = vi.fn();
  render(<QuickAddPanel api={api} medicines={[filled]} form={form} onAddFavorite={onAddFavorite} onApplySet={onApplySet} {...extra} />);
  return { onAddFavorite, onApplySet };
};

describe("QuickAddPanel", () => {
  beforeEach(() => { erx.enabled = true; vi.clearAllMocks(); });

  it("tells two favourites of one medicine apart by their dose", () => {
    const sos: RxFavorite = { ...fav, id: "f2", line: { ...fav.line, morning: 0, evening: 0, sos: true, instruction: "Only if fever" } };
    renderPanel(makeApi({ favorites: [fav, sos] }));
    const names = screen.getAllByRole("button", { name: /^Add Dolo 650/ }).map((b) => b.getAttribute("aria-label"));
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names.join("|")).toContain("Only if fever");
    expect(screen.getAllByRole("button", { name: /^Delete favourite Dolo 650/ }).map((b) => b.getAttribute("aria-label"))).toHaveLength(2);
  });

  it("does not exist when erx is off", () => {
    erx.enabled = false;
    const { container } = render(
      <QuickAddPanel api={makeApi()} medicines={[]} form={form} onAddFavorite={vi.fn()} onApplySet={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("a favourite chip hands its line to the form in one tap", () => {
    const { onAddFavorite } = renderPanel(makeApi());
    fireEvent.click(screen.getByRole("button", { name: "Add Dolo 650" }));
    expect(onAddFavorite).toHaveBeenCalledWith(fav);
  });

  it("Apply hands the set to the form", () => {
    const { onApplySet } = renderPanel(makeApi());
    expect(screen.getByText(/fever, viral/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Apply set Viral fever" }));
    expect(onApplySet).toHaveBeenCalledWith(set);
  });

  it("saves the current slip as a set with tags and the form's medicines and advice", async () => {
    const api = makeApi();
    renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Save current slip as set" }));
    fireEvent.change(screen.getByLabelText("Set name"), { target: { value: " Gastric " } });
    fireEvent.change(screen.getByLabelText("Diagnosis tags"), { target: { value: "Acidity, GERD" } });
    fireEvent.click(screen.getByRole("button", { name: "Save set" }));
    await waitFor(() => expect(api.addSet).toHaveBeenCalled());
    const arg = (api.addSet as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(arg).toMatchObject({ name: "Gastric", tags: ["acidity", "gerd"], clinicWide: false });
    expect(arg.payload).toMatchObject({ advice: "Drink water", follow_up_days: 7 });
    expect(arg.payload.medicines).toHaveLength(1);
    expect(arg.payload.medicines[0]).toMatchObject({ name: "Pan", strength: "40 mg" });
  });

  it("will not save a set without a name and shows why", () => {
    const api = makeApi();
    renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Save current slip as set" }));
    fireEvent.click(screen.getByRole("button", { name: "Save set" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name");
    expect(api.addSet).not.toHaveBeenCalled();
  });

  it("keeps the dialog open and shows the error when saving fails", async () => {
    const api = makeApi({ addSet: vi.fn(async () => "You can keep at most 100 sets. Delete one first.") });
    renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Save current slip as set" }));
    fireEvent.change(screen.getByLabelText("Set name"), { target: { value: "X1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save set" }));
    expect(await screen.findByText(/at most 100 sets/)).toBeInTheDocument();
    expect(screen.getByLabelText("Set name")).toBeInTheDocument();
  });

  it("reception (read only) can use shortcuts but not save or delete", () => {
    renderPanel(makeApi({ canWrite: false, canDelete: () => false }));
    expect(screen.queryByRole("button", { name: "Save current slip as set" })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Add Dolo 650" })).toBeInTheDocument();
  });

  it("shows nothing when there is nothing to use and the user cannot save", () => {
    const { container } = render(
      <QuickAddPanel api={makeApi({ favorites: [], sets: [], canWrite: false })} medicines={[]} form={form} onAddFavorite={vi.fn()} onApplySet={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("asks before deleting a favourite, and keeps it when the doctor backs out", async () => {
    const api = makeApi();
    renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Delete favourite Dolo 650" }));
    expect(api.removeFavorite).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    expect(api.removeFavorite).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete favourite Dolo 650" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.removeFavorite).toHaveBeenCalledWith("f1"));
  });

  it("asks before deleting a set", async () => {
    const api = makeApi();
    renderPanel(api);
    fireEvent.click(screen.getByRole("button", { name: "Delete set Viral fever" }));
    expect(api.removeSet).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.removeSet).toHaveBeenCalledWith("s1"));
  });

  const trySave = (medicines: MedicineFormItem[], f = form) => {
    const api = makeApi();
    render(<QuickAddPanel api={api} medicines={medicines} form={f} onAddFavorite={vi.fn()} onApplySet={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Save current slip as set" }));
    fireEvent.change(screen.getByLabelText("Set name"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save set" }));
    return api;
  };

  it("refuses a set with Every N hours and no number", () => {
    const api = trySave([{ ...filled, morning: false, every_hours: "0" }]);
    expect(screen.getByRole("alert")).toHaveTextContent(/how many hours/i);
    expect(api.addSet).not.toHaveBeenCalled();
  });

  it("refuses a set with a taper step that has no days", () => {
    const api = trySave([{ ...filled, taper: [{ days: "", morning: true, afternoon: false, evening: false, dose_amount: "" }] }]);
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
    expect(api.addSet).not.toHaveBeenCalled();
  });

  it("refuses a set that holds a medicine with no name", () => {
    const api = trySave([filled, { ...emptyMedicineFormItem(), strength: "5 mg" }]);
    expect(screen.getByRole("alert")).toHaveTextContent(/medicine name/i);
    expect(api.addSet).not.toHaveBeenCalled();
  });

  it("refuses advice longer than a set can hold and names the field", () => {
    const api = trySave([filled], { ...form, diet_advice: "x".repeat(1001) });
    expect(screen.getByRole("alert")).toHaveTextContent(/Diet advice is too long/);
    expect(api.addSet).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The real form: chips, Apply, the star, and the erx-off state.
// ---------------------------------------------------------------------------
const DOC = "pr-1";
const favRow = { id: "f1", doctor_id: "doc-1", practitioner_id: DOC, label: "Dolo 650", line: fav.line, use_count: 3 };
const setRow = {
  id: "s1", doctor_id: "doc-1", practitioner_id: DOC, name: "Viral fever", diagnosis_tags: ["fever"], use_count: 1,
  payload: { medicines: [{ name: "Azee", strength: "500 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 3, food: "after" }], advice: "Rest well", diet_advice: "Fluids" },
};
const inserts = (table: string) =>
  mock.current.opsOf(table).flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));
const openForm = async () => {
  render(<MemoryRouter><PrescriptionsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
  return screen.findByRole("dialog");
};

describe("Quick add inside the New Prescription form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    erx.enabled = true;
    who.current = { isStaff: false, role: "owner", myPractitionerId: DOC };
    prac.current = null;
    mock.current = createTableMock();
    mock.current.tables.rx_favorites = (ops: any[]) => ops.some((o) => o[0] === "insert") ? { data: null, error: null } : { data: [favRow], error: null };
    mock.current.tables.rx_sets = { data: [setRow], error: null };
    mock.current.tables.prescriptions = { data: [], count: 0, error: null };
    mock.current.tables.patients = { data: [], error: null };
  });

  it("a chip tap adds the medicine as an open row, and a second tap adds nothing", async () => {
    const dialog = await openForm();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Add Dolo 650" }));
    await waitFor(() => expect(within(dialog).getByDisplayValue("Dolo")).toBeInTheDocument());
    expect(within(dialog).getByDisplayValue("650 mg")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Dolo 650" }));
    expect(within(dialog).getAllByDisplayValue("Dolo")).toHaveLength(1);
  });

  it("Ctrl+Z after a chip tap takes the line out of the real form, and not once it was edited", async () => {
    const dialog = await openForm();
    const chip = () => within(dialog).getByRole("button", { name: "Add Dolo 650" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Add Dolo 650" }));
    await waitFor(() => expect(within(dialog).getByDisplayValue("Dolo")).toBeInTheDocument());
    fireEvent.keyDown(chip(), { key: "z", ctrlKey: true });
    await waitFor(() => expect(within(dialog).queryByDisplayValue("Dolo")).toBeNull());

    fireEvent.click(chip());
    await waitFor(() => expect(within(dialog).getByDisplayValue("Dolo")).toBeInTheDocument());
    fireEvent.change(within(dialog).getByDisplayValue("5"), { target: { value: "9" } });
    fireEvent.keyDown(chip(), { key: "z", ctrlKey: true });
    expect(within(dialog).getByDisplayValue("Dolo")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("9")).toBeInTheDocument();
  });

  it("Apply adds the set's medicines, fills empty advice and keeps what was typed", async () => {
    const dialog = await openForm();
    const adviceBox = () => dialog.querySelector("#new-rx-advice") as HTMLTextAreaElement;
    const dietBox = () => dialog.querySelector("#new-rx-diet") as HTMLTextAreaElement | null;
    await within(dialog).findByRole("button", { name: "Apply set Viral fever" });
    fireEvent.change(adviceBox(), { target: { value: "My own advice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply set Viral fever" }));
    await waitFor(() => expect(within(dialog).getByDisplayValue("Azee")).toBeInTheDocument());
    expect(adviceBox().value).toBe("My own advice");
    const diet = dietBox() ?? (Array.from(dialog.querySelectorAll("textarea")).find((t) => t.value === "Fluids") as HTMLTextAreaElement | undefined);
    expect(diet?.value).toBe("Fluids");
  });

  it("the star does not save a line that is already a favourite again", async () => {
    const dialog = await openForm();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Add Dolo 650" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save medicine 1 as favourite" }));
    // Already a favourite: no second row is written.
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(inserts("rx_favorites")).toHaveLength(0);
  });

  it("the star inserts a new favourite with the doctor and the line", async () => {
    mock.current.tables.rx_favorites = (ops: any[]) => ops.some((o) => o[0] === "insert") ? { data: null, error: null } : { data: [], error: null };
    const dialog = await openForm();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Apply set Viral fever" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Save medicine 1 as favourite" }));
    await waitFor(() => expect(inserts("rx_favorites")).toHaveLength(1));
    expect(inserts("rx_favorites")[0]).toMatchObject({
      doctor_id: "doc-1", practitioner_id: DOC, label: "Azee 500 mg", line: { name: "Azee", strength: "500 mg" },
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved as favourite for this doctor"));
  });

  it("with erx off there is no panel, no star and no shortcut request", async () => {
    erx.enabled = false;
    const dialog = await openForm();
    expect(within(dialog).queryByRole("region", { name: "Quick add" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /as favourite/i })).toBeNull();
    expect(mock.current.opsOf("rx_favorites")).toHaveLength(0);
    expect(mock.current.opsOf("rx_sets")).toHaveLength(0);
  });
});

describe("useRxSets scope", () => {
  const rows = (table: string) => (table === "rx_favorites"
    ? [favRow, { ...favRow, id: "f2", practitioner_id: "pr-2", label: "Other" }, { ...favRow, id: "f3", practitioner_id: null, label: "Clinic" }]
    : []);
  beforeEach(() => {
    mock.current = createTableMock();
    mock.current.tables.rx_favorites = { data: rows("rx_favorites"), error: null };
    mock.current.tables.rx_sets = { data: [], error: null };
  });

  it("reception in a single-doctor clinic sees the doctor's favourites even with no doctor of their own", async () => {
    who.current = { isStaff: true, role: "staff", myPractitionerId: null };
    const { result } = renderHook(() => useRxSets("doc-1", true, null, false));
    await waitFor(() => expect(result.current.favorites.length).toBe(3));
    expect(result.current.canWrite).toBe(false);
  });

  it("in a multi-doctor clinic only the chosen doctor's and the clinic's shortcuts show", async () => {
    who.current = { isStaff: true, role: "staff", myPractitionerId: null };
    const { result } = renderHook(() => useRxSets("doc-1", true, DOC, true));
    await waitFor(() => expect(result.current.favorites.map((f) => f.id).sort()).toEqual(["f1", "f3"]));
  });

  it("asks for nothing while disabled", () => {
    who.current = { isStaff: false, role: "owner", myPractitionerId: DOC };
    renderHook(() => useRxSets("doc-1", false, DOC, true));
    expect(mock.current.opsOf("rx_favorites")).toHaveLength(0);
    expect(mock.current.opsOf("rx_sets")).toHaveLength(0);
  });

  it("a doctor login writes only as itself", async () => {
    who.current = { isStaff: true, role: "doctor", myPractitionerId: DOC };
    const { result } = renderHook(() => useRxSets("doc-1", true, DOC, true));
    await waitFor(() => expect(result.current.favorites.length).toBeGreaterThan(0));
    expect(result.current.canWrite).toBe(true);
    expect(result.current.canClinicWide).toBe(false);
    expect(await result.current.addFavorite(fav.line, "Dolo")).toBeNull();
    expect(inserts("rx_favorites")[0]).toMatchObject({ doctor_id: "doc-1", practitioner_id: DOC });
  });
});
