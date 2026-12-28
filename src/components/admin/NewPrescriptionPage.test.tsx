/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { defaultTemplateConfig } from "@/lib/prescriptionTemplate/defaults";
import { createTableMock } from "@/test/tableMock";
import { openNewRx, renderNewRx } from "@/test/renderNewRx";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
const erx = vi.hoisted(() => ({ enabled: false }));
const view = vi.hoisted(() => ({ desktop: false }));
vi.mock("@/hooks/useIsDesktop", () => ({ useIsDesktop: () => view.desktop }));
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
    view.desktop = false;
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

  it("has exactly one Save Prescription button on a phone and on a desktop", async () => {
    await openNewRx();
    expect(screen.getAllByRole("button", { name: "Save Prescription" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    cleanup();
    view.desktop = true;
    await openNewRx();
    expect(screen.getAllByRole("button", { name: "Save Prescription" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
  });

  it("shows name, age and date under the title once a patient is typed", async () => {
    await openNewRx();
    expect(screen.queryByText(/ yrs/)).not.toBeInTheDocument();
    typeName("Meena");
    fireEvent.change(screen.getByLabelText("Age"), { target: { value: "29" } });
    expect(await screen.findByText(/^Meena · 29 yrs · \d{4}-\d{2}-\d{2}$/)).toBeInTheDocument();
  });

  it("cards follow the template's own order (medicines first)", async () => {
    const cfg = defaultTemplateConfig();
    const meds = cfg.blocks.filter((b) => b.type === "medicines");
    const rest = cfg.blocks.filter((b) => b.type !== "medicines");
    mock.current.tables.prescription_templates = {
      data: [{ id: "t1", doctor_id: "doc-1", practitioner_id: null, name: "Meds first", preset: "general", config: { ...cfg, blocks: [...meds, ...rest] }, is_default: true, created_at: "2026-11-27T10:00:00Z", updated_at: "2026-11-27T10:00:00Z" }],
      error: null,
    };
    await openNewRx();
    const medicines = await screen.findByText("Medicines", { selector: "h3, [class*=CardTitle], div" });
    const clinical = screen.getByText("Clinical details");
    expect(medicines.compareDocumentPosition(clinical) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts the helpers in a side rail on desktop (one of each), and flows them in the page on a phone", async () => {
    erx.enabled = true;
    view.desktop = true;
    mock.current.tables.appointments = { data: [], error: null };
    await openNewRx();
    const rail = screen.getByRole("complementary", { name: "Prescription helpers" });
    expect(within(rail).getByRole("region", { name: /safety/i })).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: /safety/i })).toHaveLength(1);
    cleanup();
    view.desktop = false;
    await openNewRx();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: /safety/i })).toHaveLength(1);
  });

  it("Ctrl+S saves like the button, and not while Save is disabled", async () => {
    await openNewRx();
    typeName("Walk In");
    fireEvent.keyDown(document, { key: "s", ctrlKey: true });
    await waitFor(() => expect(savedRows()).toHaveLength(1));
    cleanup();
    trial.level = "grace";
    await openNewRx();
    typeName("Walk In");
    fireEvent.keyDown(document, { key: "s", ctrlKey: true });
    expect(savedRows()).toHaveLength(1);
  });

  it("a failed Save shows the toast and moves focus to the first field with the problem", async () => {
    await openNewRx();
    fireEvent.click(screen.getByRole("button", { name: "Save Prescription" }));
    expect(toast.error).toHaveBeenCalledWith("Patient name is required");
    await waitFor(() => expect(screen.getByLabelText(/patient name/i)).toHaveFocus());
  });

  describe("patient schedule", () => {
    const pick = async (name: string) => {
      fireEvent.click(screen.getByRole("combobox", { name: "Patient schedule" }));
      fireEvent.click(await screen.findByRole("option", { name }));
    };
    const save = async () => {
      typeName("Walk In");
      fireEvent.click(screen.getByRole("button", { name: /save prescription/i }));
      await waitFor(() => expect(savedRows()).toHaveLength(1));
      return savedRows()[0];
    };
    beforeEach(() => window.localStorage.removeItem("rx.schedule.choice"));

    it("is Off by default and sends no key", async () => {
      await openNewRx();
      expect(screen.getByRole("combobox", { name: "Patient schedule" })).toHaveTextContent("Off");
      expect(screen.getByText("Printed under the medicines on the slip and the patient's link.")).toBeInTheDocument();
      expect(await save()).not.toHaveProperty("extra");
    });

    it("writes the chosen language to extra.sys_schedule and remembers it", async () => {
      await openNewRx();
      await pick("English + Hindi");
      expect((await save()).extra).toEqual({ sys_schedule: "both" });
      expect(window.localStorage.getItem("rx.schedule.choice")).toBe("both");
    });

    it("starts the next prescription on the remembered choice", async () => {
      window.localStorage.setItem("rx.schedule.choice", "hi");
      await openNewRx();
      expect(screen.getByRole("combobox", { name: "Patient schedule" })).toHaveTextContent("Hindi");
      expect((await save()).extra).toEqual({ sys_schedule: "hi" });
    });

    it("choosing Off again is remembered and omits the key", async () => {
      window.localStorage.setItem("rx.schedule.choice", "en");
      await openNewRx();
      await pick("Off");
      expect(window.localStorage.getItem("rx.schedule.choice")).toBe("off");
      expect(await save()).not.toHaveProperty("extra");
    });

    it("is not offered when the template has no medicines block", async () => {
      const cfg = defaultTemplateConfig();
      cfg.blocks = cfg.blocks.filter((b) => b.type !== "medicines");
      mock.current.tables.prescription_templates = {
        data: [{ id: "t1", doctor_id: "doc-1", practitioner_id: null, name: "No meds", config: cfg, is_default: true, sort_order: 0 }], error: null,
      };
      window.localStorage.setItem("rx.schedule.choice", "en");
      await openNewRx();
      await waitFor(() => expect(screen.queryByRole("combobox", { name: "Patient schedule" })).not.toBeInTheDocument());
      expect(await save()).not.toHaveProperty("extra");
    });
  });
});
