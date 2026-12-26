/* eslint-disable @typescript-eslint/no-explicit-any */
// The safety panel inside the real New Prescription form: what is saved, and what holds a save up.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";
import PrescriptionsPage from "./PrescriptionsPage";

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
configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 30000 });

const PAT = "22222222-2222-4222-8222-222222222222";
const checked = { rules: 3, kinds: ["allergy", "schedule"], version: 42 };
const allergy = { tier: "block", code: "ALLERGY_DIRECT", line: 0, message: "Patient has a recorded allergy to Penicillin (severe)", source: "patient record" };
const CHECK = "check_prescription_safety";
// The server's rule in these tests: Amoxil is an allergy, everything else is fine.
const answer = (args: any) => ({
  ok: true, checked, alerts: args._medicines.flatMap((m: any, i: number) => (m.name === "Amoxil" ? [{ ...allergy, line: i }] : [])),
});
const calls = (fn: string) => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === fn).map((c: any[]) => c[1]);
const events = (kind: string) => calls("log_erx_event").filter((a: any) => a._kind === kind).map((a: any) => a._ref);
const inserted = () =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));

const open = async () => {
  render(<MemoryRouter initialEntries={[`/admin/prescriptions?new=1&patient=${PAT}`]}><PrescriptionsPage /></MemoryRouter>);
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).getByRole("combobox", { name: /^Patient/ })).toHaveTextContent("Aaryan"));
  return dialog;
};
const typeName = (dialog: HTMLElement, name: string) =>
  fireEvent.change(within(dialog).getByPlaceholderText("e.g. Paracetamol"), { target: { value: name } });
const fill = (dialog: HTMLElement, name: string) => {
  typeName(dialog, name);
  fireEvent.change(within(dialog).getByPlaceholderText("e.g. 500 mg"), { target: { value: "500 mg" } });
  fireEvent.change(within(dialog).getByPlaceholderText("e.g. 5"), { target: { value: "5" } });
  fireEvent.click(within(dialog).getByLabelText("Morning"));
};
const saveButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: /save prescription|checking safety/i });
const reasonBox = (dialog: HTMLElement) => within(dialog).findByRole("textbox", { name: /Reason to continue/ });

beforeEach(() => {
  vi.clearAllMocks();
  erx.enabled = true;
  mock.current = createTableMock();
  mock.current.rpcs[CHECK] = answer;
  mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
  mock.current.tables.prescriptions = (ops: any[]) =>
    ops.some((o) => o[0] === "insert")
      ? { data: { id: "rx-new", patient_id: PAT, patient_name: "Aaryan", date: "2026-12-26", medicines: [] }, error: null }
      : { data: [], count: 0, error: null };
});

describe("PrescriptionsPage - safety checks", () => {
  it("blocks saving until the serious alert has a reason, then stores and logs both", async () => {
    const dialog = await open();
    fill(dialog, "Amoxil");
    const box = await reasonBox(dialog);
    expect(saveButton(dialog)).toBeDisabled();
    expect(saveButton(dialog)).toHaveAccessibleDescription(/reason/i);
    fireEvent.change(box, { target: { value: "abc" } });
    expect(saveButton(dialog)).toBeDisabled();
    fireEvent.change(box, { target: { value: "Tolerated before" } });
    await waitFor(() => expect(saveButton(dialog)).toBeEnabled());
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(inserted()).toHaveLength(1));
    expect(inserted()[0].safety).toEqual({
      checked, alerts: [allergy],
      overrides: [{ code: "ALLERGY_DIRECT", line: 0, reason: "Tolerated before", at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) }],
    });
    await waitFor(() => expect(events("safety_override")).toEqual([
      { code: "ALLERGY_DIRECT", line: 0, prescription_id: "rx-new", med_key: "amoxil 500 mg" },
    ]));
    // Typing the strength made the line another one, never the alert.
    expect(events("safety_alert")).toHaveLength(1);
  });

  it("sends no safety key when there is no alert", async () => {
    const dialog = await open();
    fill(dialog, "Crocin");
    await within(dialog).findByText(/3 clinical rules active/);
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(inserted()).toHaveLength(1));
    expect(inserted()[0]).not.toHaveProperty("safety");
    expect(events("safety_override")).toHaveLength(0);
  });

  it("a Save pressed before the check has answered waits for it, and is refused for a new serious alert", async () => {
    const dialog = await open();
    fill(dialog, "Amoxil");
    fireEvent.click(saveButton(dialog));
    await reasonBox(dialog);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/reason/i)));
    expect(inserted()).toHaveLength(0);
    expect(saveButton(dialog)).toBeDisabled();
  });

  it("a Save pressed early goes through by itself once the check is clean, one time", async () => {
    let release: (v: unknown) => void = () => {};
    const dialog = await open();
    mock.current.rpcs[CHECK] = (args: any) => new Promise((r) => { release = () => r(answer(args)); });
    fill(dialog, "Crocin");
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls(CHECK).some((a: any) => a._medicines[0]?.durationDays === 5)).toBe(true));
    expect(saveButton(dialog)).toBeDisabled();
    expect(saveButton(dialog)).toHaveTextContent(/checking safety/i);
    expect(inserted()).toHaveLength(0);
    release(null);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prescription added"));
    expect(inserted()).toHaveLength(1);
  });

  it("does not save something else than what was on screen when Save was pressed", async () => {
    const dialog = await open();
    mock.current.rpcs[CHECK] = () => new Promise(() => {});
    fill(dialog, "Crocin");
    fireEvent.click(saveButton(dialog));
    expect(saveButton(dialog)).toBeDisabled();
    typeName(dialog, "Crocin A");
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/save again/i)));
    expect(saveButton(dialog)).toBeEnabled();
    expect(inserted()).toHaveLength(0);
  });

  it("an allergy recorded in another tab after a clean check holds the save up", async () => {
    mock.current.rpcs[CHECK] = () => ({ ok: true, checked, alerts: [] });
    const dialog = await open();
    fill(dialog, "Amoxil");
    await within(dialog).findByText(/3 clinical rules active/);
    mock.current.rpcs[CHECK] = answer;
    fireEvent.focus(window);
    fireEvent.click(saveButton(dialog));
    await reasonBox(dialog);
    await waitFor(() => expect(saveButton(dialog)).toBeDisabled());
    expect(inserted()).toHaveLength(0);
  });

  it("an unavailable check is shown and never prevents saving", async () => {
    mock.current.rpcs[CHECK] = () => ({ data: null, error: { message: "timeout" } });
    const dialog = await open();
    fill(dialog, "Amoxil");
    expect(await within(dialog).findByText(/Safety check unavailable/)).toBeTruthy();
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(inserted()).toHaveLength(1));
  });

  it("with a check that never answers the save still goes through", async () => {
    mock.current.rpcs[CHECK] = () => new Promise(() => {});
    const dialog = await open();
    fill(dialog, "Amoxil");
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(inserted()).toHaveLength(1), { timeout: 9000 });
  });

  it("asks for nothing and saves as before when erx is off", async () => {
    erx.enabled = false;
    render(<MemoryRouter initialEntries={["/admin/prescriptions"]}><PrescriptionsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("combobox", { name: /patient/i }));
    fireEvent.click(await screen.findByRole("option", { name: /Aaryan/ }));
    fill(dialog, "Amoxil");
    expect(within(dialog).queryByRole("region", { name: "Safety checks" })).toBeNull();
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(inserted()).toHaveLength(1));
    expect(inserted()[0]).not.toHaveProperty("safety");
    expect(calls(CHECK)).toHaveLength(0);
    expect(calls("log_erx_event")).toHaveLength(0);
  });
});
