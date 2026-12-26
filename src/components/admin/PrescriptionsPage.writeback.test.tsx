/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrescriptionsPage from "./PrescriptionsPage";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: false, role: "owner", myPractitionerId: null }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined }),
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const PAT = "22222222-2222-4222-8222-222222222222";
const renderAt = (url: string) => render(<MemoryRouter initialEntries={[url]}><PrescriptionsPage /></MemoryRouter>);
const syncCalls = () => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "sync_prescription_medications");
const inserted = () =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert"));

const choosePatient = async (dialog: HTMLElement) => {
  fireEvent.click(await within(dialog).findByRole("combobox", { name: /patient/i }));
  fireEvent.click(await screen.findByRole("option", { name: /Aaryan/ }));
  await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient/ })).toHaveTextContent("Aaryan"));
};

// Opens the form for the patient, types one medicine and saves.
const fillAndSave = async (opts: { untick?: boolean } = {}) => {
  renderAt(`/admin/prescriptions?new=1&patient=${PAT}`);
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient/ })).toHaveTextContent("Aaryan"));
  fireEvent.change(within(dialog).getByPlaceholderText("e.g. Paracetamol"), { target: { value: "Crocin" } });
  fireEvent.change(within(dialog).getByPlaceholderText("e.g. 500 mg"), { target: { value: "650 mg" } });
  fireEvent.change(within(dialog).getByPlaceholderText("e.g. 5"), { target: { value: "5" } });
  fireEvent.click(within(dialog).getByLabelText("Morning"));
  if (opts.untick) {
    const box = within(dialog).queryByRole("checkbox", { name: /current medicines/i });
    if (box) fireEvent.click(box);
  }
  (await within(dialog).findByRole("button", { name: /save prescription/i })).click();
  await waitFor(() => expect(inserted().length).toBeGreaterThan(0));
  return dialog;
};

describe("PrescriptionsPage - medication write-back and patient flags", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    erx.enabled = true;
    mock.current = createTableMock();
    mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    mock.current.tables.patient_visits = { data: [], error: null };
    mock.current.tables.patient_allergies = { data: [{ allergy_name: "Penicillin", allergy_type: "drug", severity: "severe", reaction: null, drug_id: null }], error: null };
    mock.current.tables.prescriptions = (ops: any[]) =>
      ops.some((o) => o[0] === "insert")
        ? { data: { id: "rx-new", patient_id: PAT, patient_name: "Aaryan", date: "2026-12-01", medicines: [] }, error: null }
        : { data: [], count: 0, error: null };
  });

  it("shows the patient's allergies as soon as the patient is chosen (erx on)", async () => {
    renderAt(`/admin/prescriptions?new=1&patient=${PAT}`);
    expect(await screen.findByText("Allergy: Penicillin (severe)")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Edit in patient record/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /current medicines/i })).toBeChecked();
  });

  it("shows nothing new and reads no patient context when erx is off, even with a patient chosen", async () => {
    erx.enabled = false;
    renderAt("/admin/prescriptions");
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    const dialog = await screen.findByRole("dialog");
    await choosePatient(dialog);
    expect(screen.queryByText(/Edit in patient record/)).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /current medicines/i })).toBeNull();
    expect(mock.current.opsOf("patient_allergies")).toHaveLength(0);
    expect(mock.current.opsOf("patient_clinical_flags")).toHaveLength(0);
  });

  it("writes the medicines to the current medicines once, with the new id, when ticked", async () => {
    await fillAndSave();
    await waitFor(() => expect(syncCalls()).toHaveLength(1));
    expect(syncCalls()[0][1]).toEqual({ _prescription_id: "rx-new" });
  });

  it("does not call the function when the box is unticked", async () => {
    await fillAndSave({ untick: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prescription added"));
    expect(syncCalls()).toHaveLength(0);
  });

  it("does not call the function when erx is off", async () => {
    erx.enabled = false;
    renderAt("/admin/prescriptions");
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    const dialog = await screen.findByRole("dialog");
    await choosePatient(dialog);
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Paracetamol"), { target: { value: "Crocin" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 500 mg"), { target: { value: "650 mg" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 5"), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByLabelText("Morning"));
    (await within(dialog).findByRole("button", { name: /save prescription/i })).click();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prescription added"));
    expect(inserted()).toHaveLength(1);
    expect(inserted()[0][1]).toMatchObject({ patient_id: PAT });
    expect(syncCalls()).toHaveLength(0);
  });

  it("a stalled write-back never holds up the save, and the prescription is added once", async () => {
    mock.current.rpcs.sync_prescription_medications = () => new Promise(() => {});
    await fillAndSave();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prescription added"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /save prescription/i })).toBeNull());
    expect(syncCalls()).toHaveLength(1);
    expect(inserted()).toHaveLength(1);
  });

  it("a failing write-back shows a message but the prescription is still saved", async () => {
    mock.current.rpcs.sync_prescription_medications = () => ({ data: null, error: { message: "FORBIDDEN" } });
    await fillAndSave();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not be added/)));
    expect(toast.success).toHaveBeenCalledWith("Prescription added");
  });
});
