/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { createTableMock } from "@/test/tableMock";
import AllergiesTab from "./AllergiesTab";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const st = vi.hoisted(() => ({ erx: true, canRx: true }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ can: (k: string) => (k.startsWith("prescriptions.") ? st.canRx : true) }) }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: st.erx, loading: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const drug = { id: "d1", generic_name: "Penicillin V", strength: "250 mg", form: "tablet", brand_name: "Pen-V" };
const allergy = (drug_id: string | null, id = "a1", name = "Penicillin", type = "drug") => ({
  id, allergy_name: name, allergy_type: type, severity: "mild", is_active: true, drug_id,
});

const updates = () => mock.current.opsOf("patient_allergies").filter((q: any) => q.ops.some((o: any) => o[0] === "update"));

describe("AllergiesTab with smart prescribing", () => {
  beforeEach(() => {
    mock.current = createTableMock();
    st.erx = true;
    st.canRx = true;
    mock.current.tables.patient_allergies = { data: [allergy(null)] };
    mock.current.rpcs.search_drug_master = () => [drug];
    mock.current.rpcs.get_drug_master_by_ids = () => [drug];
  });

  it("links the chosen drug allergy only, with who changed it", async () => {
    mock.current.tables.patient_allergies = { data: [allergy(null, "a1", "Aspirin"), allergy(null, "a2", "Penicillin")] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Link Penicillin to drug master/ }));
    fireEvent.change(screen.getByLabelText("Search drug master"), { target: { value: "peni" } });
    fireEvent.click(await screen.findByRole("button", { name: /Penicillin V 250 mg tablet/ }));
    await waitFor(() => expect(updates().length).toBe(1));
    expect(updates()[0].ops).toContainEqual(["update", { drug_id: "d1", updated_by: "doc1" }]);
    expect(updates()[0].ops).toContainEqual(["eq", "id", "a2"]);
    const list = mock.current.opsOf("patient_allergies").find((q: any) => q.ops.some((o: any) => o[0] === "select" && o[1] === "id, allergy_name, allergy_type, drug_id"));
    expect(list.ops).toContainEqual(["eq", "patient_id", "p1"]);
  });

  it("shows the linked generic and clears the link", async () => {
    mock.current.tables.patient_allergies = { data: [allergy("d1")] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByText(/Linked: Penicillin V 250 mg tablet/)).toBeTruthy();
    expect(screen.queryByText(/allergy name no longer matches/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Clear drug link for Penicillin/ }));
    await waitFor(() => expect(updates().length).toBe(1));
    expect(updates()[0].ops).toContainEqual(["update", { drug_id: null, updated_by: "doc1" }]);
    expect(updates()[0].ops).toContainEqual(["eq", "id", "a1"]);
  });

  it("does not warn when the allergy is named by the linked brand", async () => {
    const branded = { ...drug, id: "d2", generic_name: "Paracetamol", strength: "500 mg", form: "tablet", brand_name: "Crocin" };
    mock.current.rpcs.get_drug_master_by_ids = () => [branded];
    mock.current.tables.patient_allergies = { data: [allergy("d2", "a1", "Crocin")] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByText(/Linked: Paracetamol 500 mg tablet/)).toBeTruthy();
    expect(screen.queryByText(/allergy name no longer matches/)).toBeNull();
  });

  it("offers no drug linking without a prescription permission", async () => {
    st.canRx = false;
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    await screen.findByText("Allergies");
    expect(screen.queryByRole("button", { name: /to drug master/ })).toBeNull();
    expect(screen.queryByText(/Link drug allergies to the drug master/)).toBeNull();
  });

  it("warns when an allergy that was renamed still points at the old drug", async () => {
    mock.current.tables.patient_allergies = { data: [allergy("d1", "a1", "Aspirin")] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByText(/allergy name no longer matches the drug/)).toBeTruthy();
  });

  it("says when no drug matches and when the search fails", async () => {
    mock.current.rpcs.search_drug_master = () => [];
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Link Penicillin to drug master/ }));
    fireEvent.change(screen.getByLabelText("Search drug master"), { target: { value: "zzzz" } });
    expect(await screen.findByText("No matching drug.")).toBeTruthy();
    mock.current.rpcs.search_drug_master = () => ({ data: null, error: { message: "boom" } });
    fireEvent.change(screen.getByLabelText("Search drug master"), { target: { value: "yyyy" } });
    expect(await screen.findByText("Search failed, try again.")).toBeTruthy();
  });

  it("shows an error and keeps the section when the list read fails", async () => {
    mock.current.tables.patient_allergies = (ops: any[]) =>
      ops.some((o) => o[0] === "select" && o[1] === "id, allergy_name, allergy_type, drug_id")
        ? { data: null, error: { message: "boom" } }
        : { data: [allergy(null)] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByText(/Could not load the drug allergies/)).toBeTruthy();
  });

  it("does not search the drug master for a single character", async () => {
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Link Penicillin to drug master/ }));
    const box = screen.getByLabelText("Search drug master");
    fireEvent.change(box, { target: { value: "p" } });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(mock.current.rpc).not.toHaveBeenCalledWith("search_drug_master", expect.anything());
    fireEvent.change(box, { target: { value: "pe" } });
    await waitFor(() => expect(mock.current.rpc).toHaveBeenCalledWith("search_drug_master", expect.anything()));
  });

  it("lists a food allergy only while it still carries a drug link, so the link can be cleared", async () => {
    mock.current.tables.patient_allergies = { data: [allergy(null, "a1", "Peanut", "food"), allergy("d1", "a2", "Penicillin tablet", "food")] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByRole("button", { name: /Clear drug link for Penicillin tablet/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Link Peanut to drug master/ })).toBeNull();
  });

  it("warns when only a form word is shared with the linked drug", async () => {
    mock.current.tables.patient_allergies = { data: [allergy("d1", "a1", "Aspirin tablet")] };
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByText(/allergy name no longer matches the drug/)).toBeTruthy();
  });

  it("adds an allergy exactly as before, with no drug_id in the payload", async () => {
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Add Allergy/ }));
    fireEvent.change(screen.getByPlaceholderText("e.g. Penicillin"), { target: { value: "Sulfa" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Record" }));
    await waitFor(() => expect(mock.current.opsOf("patient_allergies").some((q: any) => q.ops.some((o: any) => o[0] === "insert"))).toBe(true));
    const ins = mock.current.opsOf("patient_allergies").find((q: any) => q.ops.some((o: any) => o[0] === "insert"));
    const payload = ins.ops.find((o: any) => o[0] === "insert")[1];
    expect("drug_id" in payload).toBe(false);
    expect(payload.allergy_name).toBe("Sulfa");
  });

  it("shows no linking and makes no drug master call when erx is off", async () => {
    st.erx = false;
    render(<AllergiesTab patientId="p1" doctorId="doc1" />);
    expect(await screen.findByText("Penicillin")).toBeTruthy();
    expect(screen.queryByText(/Link drug allergies/)).toBeNull();
    expect(mock.current.rpc).not.toHaveBeenCalled();
  });
});
