/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createTableMock } from "@/test/tableMock";
import ClinicalFlagsCard from "./ClinicalFlagsCard";
import OverviewTab from "@/components/admin/medical-records/OverviewTab";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const st = vi.hoisted(() => ({ erx: true, can: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: st.erx, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ can: (k: string) => (k === "patients.medical_records" ? st.can : true) }) }));

describe("ClinicalFlagsCard", () => {
  beforeEach(() => { mock.current = createTableMock(); st.erx = true; st.can = true; });

  it("shows the defaults and saves the chosen values", async () => {
    render(<ClinicalFlagsCard patientId="p1" />);
    const preg = (await screen.findByLabelText("Pregnancy")) as HTMLSelectElement;
    expect(preg.value).toBe("unknown");
    expect((screen.getByLabelText("Kidney function") as HTMLSelectElement).value).toBe("unknown");
    fireEvent.change(preg, { target: { value: "yes" } });
    fireEvent.click(screen.getByLabelText("Breastfeeding"));
    fireEvent.change(screen.getByLabelText("Kidney function"), { target: { value: "moderate" } });
    fireEvent.click(screen.getByRole("button", { name: "Save flags" }));
    await waitFor(() => expect(mock.current.client.rpc).toHaveBeenCalledWith("set_patient_clinical_flags", {
      _patient_id: "p1", _pregnancy: "yes", _lactating: true, _kidney: "moderate",
    }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("locks the fields while a save is in progress", async () => {
    let release: (v: unknown) => void = () => {};
    mock.current.rpcs.set_patient_clinical_flags = () => new Promise((r) => { release = r; });
    render(<ClinicalFlagsCard patientId="p1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save flags" }));
    await waitFor(() => expect((screen.getByLabelText("Kidney function") as HTMLSelectElement).disabled).toBe(true));
    expect((screen.getByLabelText("Pregnancy") as HTMLSelectElement).disabled).toBe(true);
    release({ data: null, error: null });
    await waitFor(() => expect((screen.getByLabelText("Kidney function") as HTMLSelectElement).disabled).toBe(false));
  });

  it("shows an error when saving fails", async () => {
    mock.current.rpcs.set_patient_clinical_flags = () => ({ data: null, error: { message: "boom" } });
    render(<ClinicalFlagsCard patientId="p1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save flags" }));
    expect(await screen.findByText(/Could not save/)).toBeTruthy();
  });

  it("loads stored values", async () => {
    mock.current.tables.patient_clinical_flags = { data: { pregnancy: "no", lactating: false, kidney: "severe" } };
    render(<ClinicalFlagsCard patientId="p1" />);
    await waitFor(() => expect((screen.getByLabelText("Kidney function") as HTMLSelectElement).value).toBe("severe"));
  });

  it("shows what the database holds and keeps Save off until the read has finished", async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => { release = r; });
    mock.current.tables.patient_clinical_flags = { data: { pregnancy: "yes", lactating: false, kidney: "severe" } };
    const orig = mock.current.client.from.getMockImplementation();
    mock.current.client.from.mockImplementation((t: string) => {
      const b = orig(t);
      if (t !== "patient_clinical_flags") return b;
      return { select: () => ({ eq: () => ({ maybeSingle: () => gate.then(() => b.select().eq().maybeSingle()) }) }) };
    });
    render(<ClinicalFlagsCard patientId="p1" />);
    expect(screen.queryByLabelText("Pregnancy")).toBeNull();
    expect((screen.getByRole("button", { name: "Save flags" }) as HTMLButtonElement).disabled).toBe(true);
    release(null);
    await waitFor(() => expect((screen.getByLabelText("Pregnancy") as HTMLSelectElement).value).toBe("yes"));
    expect((screen.getByRole("button", { name: "Save flags" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not offer Save or call the RPC when the read fails, and can retry", async () => {
    mock.current.tables.patient_clinical_flags = { data: null, error: { message: "boom" } };
    render(<ClinicalFlagsCard patientId="p1" />);
    expect(await screen.findByText("Could not load the clinical flags.")).toBeTruthy();
    expect(screen.queryByLabelText("Pregnancy")).toBeNull();
    expect((screen.getByRole("button", { name: "Save flags" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mock.current.client.rpc).not.toHaveBeenCalledWith("set_patient_clinical_flags", expect.anything());
    mock.current.tables.patient_clinical_flags = { data: { pregnancy: "no", lactating: true, kidney: "mild" } };
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect((screen.getByLabelText("Kidney function") as HTMLSelectElement).value).toBe("mild"));
  });

  it("says nothing is recorded when the read finds no row", async () => {
    render(<ClinicalFlagsCard patientId="p1" />);
    expect(await screen.findByText(/Nothing recorded yet, or not visible to you/)).toBeTruthy();
  });

  it("without the medical records permission asks nothing and shows no values", () => {
    st.can = false;
    render(<ClinicalFlagsCard patientId="p1" />);
    expect(screen.getByText("You need medical records access to see these.")).toBeTruthy();
    expect(screen.queryByLabelText("Pregnancy")).toBeNull();
    expect(screen.queryByText("Not known")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save flags" })).toBeNull();
    expect(mock.current.client.from).not.toHaveBeenCalled();
  });

  it("renders nothing and asks nothing when erx is off", () => {
    st.erx = false;
    const { container } = render(<ClinicalFlagsCard patientId="p1" />);
    expect(container.innerHTML).toBe("");
    expect(mock.current.client.from).not.toHaveBeenCalled();
  });

  describe("on the patient record Overview", () => {
    it("shows the card when erx is on", async () => {
      render(<OverviewTab patientId="p1" />);
      expect(await screen.findByText("Clinical flags")).toBeTruthy();
      expect(mock.current.opsOf("patient_clinical_flags").length).toBeGreaterThan(0);
    });

    it("shows no card and queries no flags when erx is off", async () => {
      st.erx = false;
      render(<OverviewTab patientId="p1" />);
      expect(await screen.findByText("Medical History")).toBeTruthy();
      expect(screen.queryByText("Clinical flags")).toBeNull();
      expect(mock.current.opsOf("patient_clinical_flags").length).toBe(0);
    });
  });
});
