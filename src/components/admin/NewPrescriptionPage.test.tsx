/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";
import { openNewRx, renderNewRx } from "@/test/renderNewRx";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
const trial = vi.hoisted(() => ({ level: "full" }));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: trial.level }) }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: false, role: "owner", myPractitionerId: null }) };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined, loading: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const APPT = "11111111-1111-4111-8111-111111111111";
const PATIENTS = [{ id: "p1", name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }];

const savedRows = () =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));
const where = () => screen.getByTestId("where").textContent;
const typeName = (v: string) => fireEvent.change(screen.getByLabelText(/patient name/i), { target: { value: v } });

describe("New prescription page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    erx.enabled = false;
    trial.level = "full";
    mock.current = createTableMock();
    mock.current.tables.patients = { data: PATIENTS, error: null };
    mock.current.tables.prescriptions = (ops: any[]) =>
      ops.some((o) => o[0] === "insert")
        ? { data: { id: "rx1", patient_id: null, patient_name: "Walk In", date: "2026-11-18", medicines: [] }, error: null }
        : { data: [], count: 0, error: null };
  });

  it("renders its own page with a back link, the title and the same fields", async () => {
    await openNewRx();
    expect(screen.getByRole("heading", { name: "New prescription" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /back to prescriptions/i })).toHaveAttribute("href", "/admin/prescriptions");
    expect(screen.getByLabelText(/patient name/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save prescription/i })).toBeEnabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("saves, shows the slip, and goes back to the list when the slip is closed", async () => {
    await openNewRx();
    typeName("Walk In");
    fireEvent.click(screen.getByRole("button", { name: /save prescription/i }));
    await waitFor(() => expect(savedRows()).toHaveLength(1));
    expect(savedRows()[0]).toMatchObject({ doctor_id: "doc-1", patient_name: "Walk In" });
    expect(toast.success).toHaveBeenCalledWith("Prescription added");
    // The slip opens over the page and nothing asks "leave without saving?".
    const slip = await screen.findByRole("dialog");
    expect(where()).toBe("/admin/prescriptions/new");
    fireEvent.keyDown(slip, { key: "Escape" });
    await waitFor(() => expect(where()).toBe("/admin/prescriptions"));
    expect(screen.queryByText("Leave without saving?")).not.toBeInTheDocument();
  });

  it("Back leaves at once when nothing was entered", async () => {
    await openNewRx();
    fireEvent.click(screen.getByRole("link", { name: /back to prescriptions/i }));
    await waitFor(() => expect(where()).toBe("/admin/prescriptions"));
    expect(screen.queryByText("Leave without saving?")).not.toBeInTheDocument();
  });

  it("Back asks first when something was typed: keep editing stays, leave goes", async () => {
    await openNewRx();
    typeName("Someone");
    fireEvent.click(screen.getByRole("link", { name: /back to prescriptions/i }));
    const ask = await screen.findByRole("alertdialog");
    expect(within(ask).getByText("Leave without saving?")).toBeInTheDocument();
    expect(where()).toBe("/admin/prescriptions/new");

    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(where()).toBe("/admin/prescriptions/new");
    expect(screen.getByLabelText(/patient name/i)).toHaveValue("Someone");

    fireEvent.click(screen.getByRole("link", { name: /back to prescriptions/i }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(where()).toBe("/admin/prescriptions"));
  });

  it("warns on tab close or reload only while there is unsaved input", async () => {
    await openNewRx();
    const closeTab = () => {
      const ev = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(closeTab()).toBe(false);
    typeName("Someone");
    await waitFor(() => expect(closeTab()).toBe(true));
    typeName("");
    await waitFor(() => expect(closeTab()).toBe(false));
  });

  it("a saved form is not asked about again", async () => {
    await openNewRx();
    typeName("Walk In");
    fireEvent.click(screen.getByRole("button", { name: /save prescription/i }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(screen.getByLabelText(/patient name/i)).toHaveValue(""));
    const ev = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });

  it("in a clinic in grace the page says so and Save stays disabled and refuses", async () => {
    trial.level = "grace";
    await openNewRx();
    expect(screen.getByText("Upgrade to continue editing")).toBeInTheDocument();
    typeName("Walk In");
    const save = screen.getByRole("button", { name: /save prescription/i });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(savedRows()).toHaveLength(0);
  });

  it("the list's New Prescription button is a link to the page", async () => {
    renderNewRx("/admin/prescriptions");
    const link = await screen.findByRole("link", { name: /new prescription/i });
    expect(link).toHaveAttribute("href", "/admin/prescriptions/new");
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: "New prescription" })).toBeInTheDocument();
    expect(where()).toBe("/admin/prescriptions/new");
  });

  it("the list's button is disabled in grace, with the reason", async () => {
    trial.level = "grace";
    renderNewRx("/admin/prescriptions");
    const btn = await screen.findByRole("button", { name: /new prescription/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Upgrade to continue editing");
    expect(screen.queryByRole("link", { name: /new prescription/i })).not.toBeInTheDocument();
  });

  it("an old ?new=1 link on the list goes to the page, keeping the appointment and consult mode", async () => {
    renderNewRx(`/admin/prescriptions?new=1&appointment=${APPT}&consult=video&other=x`);
    await screen.findByRole("heading", { name: "New prescription" });
    expect(where()).toBe(`/admin/prescriptions/new?appointment=${APPT}&consult=video`);
  });

  it("an old ?new=1 link with a patient, or with nothing, also goes to the page", async () => {
    const P = "22222222-2222-4222-8222-222222222222";
    const first = renderNewRx(`/admin/prescriptions?new=1&patient=${P}`);
    await screen.findByRole("heading", { name: "New prescription" });
    expect(where()).toBe(`/admin/prescriptions/new?patient=${P}`);
    first.unmount();
    renderNewRx("/admin/prescriptions?new=1");
    await screen.findByRole("heading", { name: "New prescription" });
    expect(where()).toBe("/admin/prescriptions/new");
  });
});
