/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createTableMock } from "@/test/tableMock";
import PatientFlagsStrip from "./PatientFlagsStrip";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const st = vi.hoisted(() => ({ can: true, role: "owner" }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ role: st.role, profile: { id: "clinic-1" }, can: (k: string) => (k === "patients.medical_records" ? st.can : true) }),
}));

const show = (id = "p1") => render(<MemoryRouter><PatientFlagsStrip patientId={id} /></MemoryRouter>);

describe("PatientFlagsStrip", () => {
  beforeEach(() => { mock.current = createTableMock(); st.can = true; st.role = "owner"; });

  it("shows drug allergies (severe marked) and the clinical flags with a link to the record", async () => {
    mock.current.tables.patient_allergies = { data: [
      { allergy_name: "Penicillin", allergy_type: "drug", severity: "severe", reaction: null, drug_id: null },
      { allergy_name: "Aspirin", allergy_type: "drug", severity: "mild", reaction: null, drug_id: null },
      { allergy_name: "Peanuts", allergy_type: "food", severity: "severe", reaction: null, drug_id: null },
    ], error: null };
    mock.current.tables.patient_clinical_flags = { data: { pregnancy: "yes", lactating: true, kidney: "moderate" }, error: null };
    show();
    expect(await screen.findByText("Allergy: Penicillin (severe)")).toBeTruthy();
    expect(screen.getByText("Allergy: Aspirin")).toBeTruthy();
    expect(screen.getByText("Allergy (food): Peanuts (severe)")).toBeTruthy();
    expect(screen.getByText("Pregnant")).toBeTruthy();
    expect(screen.getByText("Lactating")).toBeTruthy();
    expect(screen.getByText("Kidney: moderate")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Edit in patient record/ }).getAttribute("href")).toBe("/admin/patients/p1");
    expect(screen.getByRole("link", { name: /Edit in patient record/ }).getAttribute("target")).toBe("_blank");
  });

  it("shows a grey chip when no allergies are recorded", async () => {
    show();
    expect(await screen.findByText("No allergies recorded")).toBeTruthy();
    expect(screen.queryByText("Pregnant")).toBeNull();
  });

  it("says it could not check when the read fails, never 'no allergies'", async () => {
    mock.current.tables.patient_allergies = { data: null, error: { message: "x" } };
    show();
    expect(await screen.findByText(/Could not check allergies/)).toBeTruthy();
    expect(screen.queryByText("No allergies recorded")).toBeNull();
  });

  it("never says 'No allergies recorded' for a patient with only a food allergy", async () => {
    mock.current.tables.patient_allergies = { data: [
      { allergy_name: "Peanuts", allergy_type: "food", severity: "severe", reaction: null, drug_id: null },
    ], error: null };
    show();
    expect(await screen.findByText("Allergy (food): Peanuts (severe)")).toBeTruthy();
    expect(screen.queryByText("No allergies recorded")).toBeNull();
  });

  it("tells a doctor login the rows may be hidden when nothing came back and the check is not a clear yes", async () => {
    st.role = "doctor";
    mock.current.rpcs.clinical_row_visible = () => ({ data: false, error: null });
    show();
    expect(await screen.findByText(/may be hidden by the clinic's visibility setting/)).toBeTruthy();
    expect(screen.queryByText("No allergies recorded")).toBeNull();
  });

  it("a doctor login who may see the patient still gets 'No allergies recorded'", async () => {
    st.role = "doctor";
    mock.current.rpcs.clinical_row_visible = () => ({ data: true, error: null });
    show();
    expect(await screen.findByText("No allergies recorded")).toBeTruthy();
  });

  it("says allergies were not checked without access to the records, and asks nothing", () => {
    st.can = false;
    show("p1");
    expect(screen.getByText(/Allergies not shown: no access to medical records/)).toBeTruthy();
    expect(mock.current.queries).toHaveLength(0);
  });

  it("renders nothing without a patient", () => {
    const { container } = show("");
    expect(container).toBeEmptyDOMElement();
    expect(mock.current.queries).toHaveLength(0);
  });
});
