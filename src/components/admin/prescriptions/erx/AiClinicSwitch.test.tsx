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
const who = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: who.role !== "owner", role: who.role, myPractitionerId: null }) };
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
  mock.current = createTableMock();
  mock.current.rpcs.set_erx_ai_clinic = () => ({ data: { ok: true }, error: null });
});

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
