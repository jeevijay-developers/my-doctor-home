/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createTableMock } from "@/test/tableMock";
import { emptyMedicineFormItem, type MedicineFormItem } from "../rxShared";
import PrescriptionsPage from "../../PrescriptionsPage";
import AiInstructionsAssist from "./AiInstructionsAssist";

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

const LABEL = "Suggestion from an AI helper. Read and edit it. You decide.";
const med = (patch: Partial<MedicineFormItem> = {}): MedicineFormItem => ({
  ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg", morning: true, durationDays: "5", ...patch,
});
const writeText = vi.fn(async () => undefined);
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

const draftButton = () => screen.queryByRole("button", { name: /draft patient instructions/i });
const draftBox = () => screen.queryByRole("textbox", { name: LABEL });
const accessCalls = () => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "clinic_erx_ai_enabled");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const draft = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /draft patient instructions/i }));
  return screen.findByRole("textbox", { name: LABEL });
};

beforeEach(() => {
  vi.clearAllMocks();
  erx.enabled = true;
  mock.current = createTableMock();
  mock.current.rpcs.clinic_erx_ai_enabled = () => true;
  mock.current.invoke.mockResolvedValue({ data: { text: "- Take Dolo in the morning" }, error: null });
});

describe("AiInstructionsAssist", () => {
  it("is hidden when a switch is off", async () => {
    mock.current.rpcs.clinic_erx_ai_enabled = () => false;
    render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    await settle();
    expect(accessCalls()).toHaveLength(1);
    expect(draftButton()).toBeNull();
  });

  it("is hidden without a medicine and asks nothing", async () => {
    render(<AiInstructionsAssist medicines={[emptyMedicineFormItem()]} patientId="p1" />);
    await settle();
    expect(draftButton()).toBeNull();
    expect(accessCalls()).toHaveLength(0);
  });

  it("sends nothing until pressed, then only the allowed fields", async () => {
    render(<AiInstructionsAssist medicines={[med({ generic: "Paracetamol", instruction: "With water" })]} patientId="p1" />);
    await screen.findByRole("button", { name: /draft patient instructions/i });
    expect(mock.current.invoke).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "hi" } });
    await draft();
    expect(mock.current.invoke).toHaveBeenCalledWith("erx-ai-assist", {
      body: {
        language: "hi",
        lines: [{ name: "Dolo 650 mg", frequency: "Morning  ·  After Food", duration: "5 days", instruction: "With water" }],
      },
    });
  });

  it("does not send a half-finished line", async () => {
    render(<AiInstructionsAssist medicines={[med({ every_hours: "0", morning: false })]} patientId="p1" />);
    fireEvent.click(await screen.findByRole("button", { name: /draft patient instructions/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/every how many hours/i);
    expect(mock.current.invoke).not.toHaveBeenCalled();
  });

  it("shows the labelled draft and copies the edited text only when asked", async () => {
    render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    const box = await draft();
    expect(box).toHaveValue("- Take Dolo in the morning");
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "- Edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("- Edited"));
    expect(await screen.findByText(/copied\./i)).toBeInTheDocument();
  });

  it("says so when the text cannot be copied", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    await draft();
    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
    expect(await screen.findByText(/could not copy/i)).toBeInTheDocument();
  });

  it("drops the draft when the lines, the patient or the language change", async () => {
    const view = render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    await draft();
    view.rerender(<AiInstructionsAssist medicines={[med({ durationDays: "3" })]} patientId="p1" />);
    expect(draftBox()).toBeNull();
    // Going back does not bring the old text back.
    view.rerender(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    expect(draftBox()).toBeNull();
    await draft();
    view.rerender(<AiInstructionsAssist medicines={[med()]} patientId="p2" />);
    expect(draftBox()).toBeNull();
    await draft();
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "hi" } });
    expect(draftBox()).toBeNull();
  });

  it("ignores an answer that arrives after the medicines changed", async () => {
    let answer: (v: unknown) => void = () => {};
    mock.current.invoke.mockReturnValue(new Promise((r) => { answer = r; }));
    const view = render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    fireEvent.click(await screen.findByRole("button", { name: /draft patient instructions/i }));
    view.rerender(<AiInstructionsAssist medicines={[med({ durationDays: "3" })]} patientId="p1" />);
    await act(async () => answer({ data: { text: "old" }, error: null }));
    expect(draftBox()).toBeNull();
    expect(draftButton()).toBeEnabled();
  });

  it("clears the draft on Dismiss", async () => {
    render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    await draft();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(draftBox()).toBeNull();
  });

  it("shows why a draft could not be written", async () => {
    mock.current.invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ code: "AI_OFF" }), { status: 403 }) } });
    render(<AiInstructionsAssist medicines={[med()]} patientId="p1" />);
    fireEvent.click(await screen.findByRole("button", { name: /draft patient instructions/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/switched off/i);
    expect(draftBox()).toBeNull();
  });
});

describe("in the New Prescription form", () => {
  const open = async () => {
    render(<MemoryRouter initialEntries={["/admin/prescriptions"]}><PrescriptionsPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Paracetamol"), { target: { value: "Dolo" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 500 mg"), { target: { value: "650 mg" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 5"), { target: { value: "5" } });
    return dialog;
  };
  const fieldValues = (dialog: HTMLElement) =>
    within(dialog).getAllByRole("textbox").filter((e) => e !== draftBox()).map((e) => (e as HTMLInputElement).value);

  it("offers a draft and writes none of it into the form", async () => {
    const dialog = await open();
    const before = await (async () => { await screen.findByRole("button", { name: /draft patient instructions/i }); return fieldValues(dialog); })();
    await draft();
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(fieldValues(dialog)).toEqual(before);
  });

  it("shows nothing and asks nothing with smart prescribing off", async () => {
    erx.enabled = false;
    await open();
    await settle();
    expect(draftButton()).toBeNull();
    expect(accessCalls()).toHaveLength(0);
  });
});
