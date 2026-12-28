/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";
import PrescriptionsPage from "../../PrescriptionsPage";
import AiClinicSwitch from "./AiClinicSwitch";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
const who = vi.hoisted(() => ({ role: "owner", clinic: "doc-1" }));
vi.mock("@/hooks/useProfile", () => {
  const first = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  const second = { ...first, id: "doc-2" };
  return { useProfile: () => ({ profile: who.clinic === "doc-1" ? first : second, can: () => true, isStaff: who.role !== "owner", role: who.role, myPractitionerId: null }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined }),
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const theSwitch = () => screen.queryByRole("switch", { name: /AI helper/i });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const setCalls = () => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "set_erx_ai_clinic").map((c: any[]) => c[1]);

beforeEach(() => {
  vi.clearAllMocks();
  erx.enabled = true;
  who.role = "owner";
  who.clinic = "doc-1";
  mock.current = createTableMock();
  mock.current.rpcs.set_erx_ai_clinic = () => ({ data: { ok: true }, error: null });
  mock.current.rpcs.clinic_erx_ai_enabled = () => true;
});

/** Each access check waits until the test answers it. */
const heldChecks = () => {
  const answers: ((v: unknown) => void)[] = [];
  mock.current.rpcs.clinic_erx_ai_enabled = () => new Promise((resolve) => answers.push(resolve));
  return answers;
};
const flip = async () => {
  await waitFor(() => expect(theSwitch()).toBeEnabled());
  fireEvent.click(theSwitch()!);
};

describe("AiClinicSwitch", () => {
  it("shows the owner the stored setting and what is sent", async () => {
    mock.current.tables.erx_ai_clinic_settings = { data: [{ enabled: true }], error: null };
    render(<AiClinicSwitch />);
    await waitFor(() => expect(theSwitch()).toBeChecked());
    expect(screen.getByText(/medicine names, dose lines.*no patient details/i)).toBeInTheDocument();
  });

  it.each(["staff", "doctor"])("is not shown to a %s login", async (role) => {
    who.role = role;
    render(<AiClinicSwitch />);
    await settle();
    expect(theSwitch()).toBeNull();
    expect(mock.current.opsOf("erx_ai_clinic_settings")).toHaveLength(0);
  });

  it("calls the RPC with the toggled value, both ways", async () => {
    render(<AiClinicSwitch />);
    await waitFor(() => expect(theSwitch()).toBeEnabled());
    expect(theSwitch()).not.toBeChecked();
    fireEvent.click(theSwitch()!);
    await waitFor(() => expect(theSwitch()).toBeChecked());
    await waitFor(() => expect(theSwitch()).toBeEnabled());
    fireEvent.click(theSwitch()!);
    await waitFor(() => expect(theSwitch()).not.toBeChecked());
    expect(setCalls()).toEqual([{ _on: true }, { _on: false }]);
  });

  it("stays as it was when the change is refused", async () => {
    mock.current.rpcs.set_erx_ai_clinic = () => ({ data: { ok: false, error: "FORBIDDEN" }, error: null });
    render(<AiClinicSwitch />);
    await waitFor(() => expect(theSwitch()).toBeEnabled());
    fireEvent.click(theSwitch()!);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(theSwitch()).not.toBeChecked();
  });

  it("cannot be changed when the setting could not be read", async () => {
    mock.current.tables.erx_ai_clinic_settings = { data: null, error: { message: "x" } };
    render(<AiClinicSwitch />);
    expect(await screen.findByText(/could not load/i)).toBeInTheDocument();
    expect(theSwitch()).toBeDisabled();
  });

  it("stays disabled until the access check after a change has answered", async () => {
    const answers = heldChecks();
    render(<AiClinicSwitch />);
    await flip();
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(theSwitch()).toBeChecked();
    expect(theSwitch()).toBeDisabled();
    await act(async () => answers[0](true));
    await waitFor(() => expect(theSwitch()).toBeEnabled());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows only the final state's message after on, off and on again", async () => {
    let n = 0;
    mock.current.rpcs.clinic_erx_ai_enabled = () => ++n > 1;
    render(<AiClinicSwitch />);
    await flip();
    expect(await screen.findByRole("status")).toHaveTextContent(/switched off for all clinics/i);
    await flip();
    await waitFor(() => expect(theSwitch()).not.toBeChecked());
    expect(screen.queryByRole("status")).toBeNull();
    await flip();
    await waitFor(() => expect(theSwitch()).toBeChecked());
    await waitFor(() => expect(theSwitch()).toBeEnabled());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ignores a late answer that belongs to an older toggle", async () => {
    const answers = heldChecks();
    const view = render(<AiClinicSwitch />);
    await flip();
    await waitFor(() => expect(answers).toHaveLength(1));
    who.clinic = "doc-2";
    view.rerender(<AiClinicSwitch />);
    await flip();
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[0](false));
    expect(screen.queryByRole("status")).toBeNull();
    expect(theSwitch()).toBeDisabled();
    await act(async () => answers[1](true));
    await waitFor(() => expect(theSwitch()).toBeEnabled());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says the check failed instead of claiming the helper is off", async () => {
    mock.current.rpcs.clinic_erx_ai_enabled = () => ({ data: null, error: { message: "x" } });
    render(<AiClinicSwitch />);
    await flip();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Saved. Could not confirm whether the helper is available right now.",
    );
    expect(screen.queryByText(/switched off/i)).toBeNull();
    await waitFor(() => expect(theSwitch()).toBeEnabled());
  });
});

describe("on the Prescriptions page", () => {
  const page = () => render(<MemoryRouter><PrescriptionsPage /></MemoryRouter>);

  it("is there when smart prescribing is on", async () => {
    page();
    await waitFor(() => expect(theSwitch()).toBeInTheDocument());
  });

  it("is not there when smart prescribing is off", async () => {
    erx.enabled = false;
    page();
    await settle();
    expect(theSwitch()).toBeNull();
    expect(mock.current.opsOf("erx_ai_clinic_settings")).toHaveLength(0);
  });
});
