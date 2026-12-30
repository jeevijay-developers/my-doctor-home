/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";
import { openNewRx, renderNewRx } from "@/test/renderNewRx";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
const who = vi.hoisted(() => ({
  current: { isStaff: false, role: "owner", myPractitionerId: null as string | null },
}));
const prac = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, ...who.current }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () =>
    prac.current ?? { isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined },
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const APPT = "11111111-1111-4111-8111-111111111111";
const PAT = "22222222-2222-4222-8222-222222222222";
const DOC_A = "33333333-3333-4333-8333-333333333333";
const DOC_B = "44444444-4444-4444-8444-444444444444";

const savedRows = () =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));

const save = async (dialog: HTMLElement) => {
  (await within(dialog).findByRole("button", { name: /save prescription/i })).click();
  await waitFor(() => expect(savedRows()).toHaveLength(1));
  return savedRows()[0];
};

const doctors = [
  { id: DOC_A, display_name: "Dr A", is_active: true },
  { id: DOC_B, display_name: "Dr B", is_active: true },
];
const multi = () => ({
  isMulti: true, active: doctors, bookable: doctors, practitioners: doctors,
  byId: (id: string | null) => doctors.find((d) => d.id === id),
});

describe("PrescriptionsPage - e-prescribing link", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    erx.enabled = true;
    who.current = { isStaff: false, role: "owner", myPractitionerId: null };
    prac.current = null;
    mock.current = createTableMock();
    mock.current.tables.appointments = {
      data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", patient_age: 34, patient_weight: 62.5, practitioner_id: DOC_B, appointment_type: "online" },
      error: null,
    };
    mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    mock.current.tables.patient_visits = { data: [], error: null };
    mock.current.tables.prescriptions = (ops: any[]) =>
      ops.some((o) => o[0] === "insert")
        ? { data: { id: "rx1", patient_id: PAT, patient_name: "Aaryan", date: "2026-11-18", medicines: [] }, error: null }
        : { data: [], count: 0, error: null };
  });

  it("opens prefilled from the appointment and clears the params", async () => {
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient(:|$)/ })).toHaveTextContent("Aaryan"));
    expect(within(dialog).getByLabelText("Age")).toHaveValue("34");
    expect(within(dialog).getByRole("combobox", { name: /consultation type/i })).toHaveTextContent("Video");
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/admin\/prescriptions\/new$/);
  });

  // What the counter types in "Diagnosis / Reason for visit" is stored in service_name.
  it.each([
    ["counter text", "clinic", "Dengue", "Dengue"],
    ["a clinic service picked online or at the counter", "clinic", "consultation", ""],
    ["an online booking", "online", "Dengue", ""],
  ])("fills the diagnosis from the appointment only for %s", async (_n, type, typed, expected) => {
    mock.current.tables.appointments = {
      data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", practitioner_id: DOC_B, appointment_type: type, service_name: typed },
      error: null,
    };
    mock.current.tables.services = { data: [{ name: "Consultation" }], error: null };
    mock.current.tables.packages = { data: [], error: null };
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    expect(within(dialog).getByLabelText(/^diagnosis/i)).toHaveValue(expected);
  });

  it.each([
    ["a reason the clinic has diagnosed before", "dengue", "dengue"],
    ["a symptom", "knee pain", ""],
  ])("fills the complaint, and the diagnosis only for %s", async (_n, reason, expected) => {
    mock.current.tables.appointments = {
      data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", practitioner_id: DOC_B, appointment_type: "clinic", service_name: "Root canal", chief_complaint: reason },
      error: null,
    };
    mock.current.tables.prescriptions = { data: [{ diagnosis: "Dengue" }], count: 0, error: null };
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    expect(await within(dialog).findByDisplayValue(reason, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^diagnosis/i)).toHaveValue(expected);
    if (!expected) {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use as diagnosis" }));
      expect(within(dialog).getByLabelText(/^diagnosis/i)).toHaveValue(reason);
    }
    expect(within(dialog).queryByRole("button", { name: "Use as diagnosis" })).not.toBeInTheDocument();
  });

  it("keeps the diagnosis of the appointment's own visit over a known reason", async () => {
    mock.current.tables.appointments = {
      data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", practitioner_id: DOC_B, appointment_type: "clinic", chief_complaint: "Dengue" },
      error: null,
    };
    mock.current.tables.prescriptions = { data: [{ diagnosis: "Dengue" }], count: 0, error: null };
    mock.current.tables.patient_visits = { data: [{ diagnosis: "Malaria", reason_for_visit: "", symptoms: "" }], error: null };
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    await waitFor(() => expect(within(dialog).getByLabelText(/^diagnosis/i)).toHaveValue("Malaria"));
  });

  it("saves appointment_id and consult_mode, and no visit_id when no visit was found", async () => {
    const row = await save(await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`));
    expect(row).toMatchObject({ appointment_id: APPT, consult_mode: "video", patient_id: PAT });
    expect(row).not.toHaveProperty("visit_id");
    expect(row).not.toHaveProperty("practitioner_id");
  });

  // The patient's visit of the day (found by date); the visit linked to the appointment is a separate question.
  const visitOfTheDay = (row: Record<string, unknown>) => (ops: any[]) =>
    ({ data: ops.some((o) => o[0] === "eq" && o[1] === "appointment_id") ? [] : [row], error: null });

  it("does not save visit_id yet, even when the auto-fill found the patient's visit", async () => {
    mock.current.tables.patient_visits = visitOfTheDay({ id: "v1", reason_for_visit: "Fever", symptoms: "" });
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    await screen.findByText(/Filled in from this patient's visit/);
    const row = await save(dialog);
    expect(row).toMatchObject({ appointment_id: APPT });
    expect(row).not.toHaveProperty("visit_id");
  });

  it("opens from a patient link with no appointment or consult mode stored", async () => {
    const dialog = await openNewRx(`/admin/prescriptions/new?patient=${PAT}`);
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient(:|$)/ })).toHaveTextContent("Aaryan"));
    const row = await save(dialog);
    expect(row).toMatchObject({ patient_id: PAT });
    expect(row).not.toHaveProperty("appointment_id");
    // With smart prescribing on, a consultation without any link starts as (and is saved as) "In person".
    expect(row).toMatchObject({ consult_mode: "in_person" });
    expect(row).not.toHaveProperty("visit_id");
  });

  it("ignores invalid ids and still opens a blank form", async () => {
    const dialog = await openNewRx("/admin/prescriptions/new?appointment=nope");
    expect(within(dialog).getByLabelText(/patient name/i)).toHaveValue("");
    expect(mock.current.opsOf("appointments")).toHaveLength(0);
  });

  it("does nothing with the params when smart prescribing is off", async () => {
    erx.enabled = false;
    await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    expect(screen.getByLabelText(/patient name/i)).toHaveValue("");
    expect(screen.getByTestId("where")).toHaveTextContent(`appointment=${APPT}`);
    expect(mock.current.opsOf("appointments")).toHaveLength(0);
  });

  const pickOtherDoctor = async (dialog: HTMLElement) => {
    expect(within(dialog).getByRole("combobox", { name: "Prescribing doctor" })).toHaveTextContent("Dr B");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Prescribing doctor" }));
    fireEvent.click(await screen.findByRole("option", { name: /Dr A/ }));
  };

  it.each([
    ["the owner (who has a doctor row of their own)", { isStaff: false, role: "owner", myPractitionerId: DOC_A as string | null }],
    ["reception", { isStaff: true, role: "staff", myPractitionerId: null as string | null }],
  ])("%s starts on the appointment's doctor and can pick another", async (_n, who2) => {
    prac.current = multi();
    who.current = who2;
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    expect(await within(dialog).findByText("Taken from the appointment")).toBeInTheDocument();
    await pickOtherDoctor(dialog);
    expect(await save(dialog)).toMatchObject({ practitioner_id: DOC_A, appointment_id: APPT });
  });

  it("a doctor login does not send practitioner_id", async () => {
    prac.current = multi();
    who.current = { isStaff: true, role: "doctor", myPractitionerId: DOC_A };
    const row = await save(await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`));
    expect(row).toMatchObject({ appointment_id: APPT });
    expect(row).not.toHaveProperty("practitioner_id");
  });

  it("does not open while the doctor list is still loading", async () => {
    prac.current = { ...multi(), loading: true };
    renderNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    expect(await screen.findByText(/Loading the prescription details/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save prescription/i })).toBeDisabled();
    expect(screen.getByTestId("where")).toHaveTextContent(`appointment=${APPT}`);
  });

  it("a visit value the doctor cleared is not brought back by linking the visit", async () => {
    mock.current.tables.patient_visits = visitOfTheDay({ id: "v1", reason_for_visit: "Private reason", symptoms: "" });
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    await screen.findByText(/Filled in from this patient's visit/);
    fireEvent.change(within(dialog).getByLabelText("Complaint"), { target: { value: "" } });
    const row = await save(dialog);
    expect(row).not.toHaveProperty("visit_id");
    expect(row).toMatchObject({ appointment_id: APPT });
  });

  it("keeps the appointment link when the appointment has no patient record", async () => {
    mock.current.tables.appointments = {
      data: { id: APPT, patient_id: null, patient_name: "Walk In", patient_age: null, patient_weight: null, practitioner_id: null, appointment_type: "in_clinic" },
      error: null,
    };
    expect(await save(await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`))).toMatchObject({ appointment_id: APPT, consult_mode: "in_person" });
  });

  it("fills age and weight from the patient record when the appointment has none", async () => {
    mock.current.tables.appointments = {
      data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", patient_age: null, patient_weight: null, practitioner_id: null, appointment_type: "in_clinic" },
      error: null,
    };
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    await waitFor(() => expect(within(dialog).getByLabelText("Age")).toHaveValue("34"));
    expect(within(dialog).getByLabelText("Weight (kg)")).toHaveValue("62.5");
  });

  it("changing the patient drops the appointment link and the consult mode, and the select says so", async () => {
    const dialog = await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient(:|$)/ })).toHaveTextContent("Aaryan"));
    expect(within(dialog).getByRole("combobox", { name: /consultation type/i })).toHaveTextContent("Video");
    fireEvent.click(within(dialog).getByRole("button", { name: /clear patient/i }));
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /consultation type/i })).not.toHaveTextContent("Video"));
    fireEvent.change(await within(dialog).findByLabelText(/patient name/i), { target: { value: "Someone Else" } });
    const row = await save(dialog);
    expect(row).not.toHaveProperty("appointment_id");
    // The mode that came from the appointment (Video) goes; the default (In person) takes its place.
    expect(row).toMatchObject({ consult_mode: "in_person" });
  });

  it("tells the user when the appointment could not be loaded", async () => {
    mock.current.tables.appointments = { data: null, error: { message: "boom" } };
    await openNewRx(`/admin/prescriptions/new?appointment=${APPT}`);
    expect(toast.error).toHaveBeenCalledWith("Could not load the appointment. Choose the patient below.");
  });

  it("with smart prescribing off a hand-made prescription writes none of the links and hides the consult type", async () => {
    erx.enabled = false;
    mock.current.tables.appointments = { data: [], error: null };
    mock.current.tables.patient_visits = { data: [{ id: "v1", reason_for_visit: "Fever", symptoms: "" }], error: null };
    const dialog = await openNewRx();
    expect(within(dialog).queryByRole("combobox", { name: /consultation type/i })).not.toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole("combobox", { name: /^patient(:|$)/i }));
    fireEvent.click(await screen.findByRole("option", { name: "Aaryan (8871876376)" }, { timeout: 4000 }));
    await screen.findByText(/Filled in from this patient's visit/);
    const row = await save(dialog);
    for (const k of ["appointment_id", "consult_mode", "visit_id"]) expect(row).not.toHaveProperty(k);
  });
});
