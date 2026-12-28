/* eslint-disable @typescript-eslint/no-explicit-any */
// The detail sheet with smart prescribing: amending an issued prescription, badges and versions.
// Rendered through PrescriptionsPage, so the detail select and the page wiring are covered too.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { createTableMock } from "@/test/tableMock";
import { clearErxEnabledCache, issueIfErxOn } from "@/lib/rx/issue";
import PrescriptionsPage from "../PrescriptionsPage";

const mock = vi.hoisted(() => ({ current: null as any }));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: false, role: "owner", myPractitionerId: null }) };
});
const SINGLE = { isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined };
const prac = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/hooks/usePractitioners", () => ({ usePractitioners: () => prac.current ?? SINGLE }));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
// The dispense dialog has its own tests; here only what it does to the prescription matters.
vi.mock("./DispenseButton", () => ({
  DispenseButton: ({ prescriptionId, onDispensed }: any) => (
    <button onClick={() => { void issueIfErxOn("doc-1", prescriptionId); onDispensed("sale-1"); }}>Dispense stub</button>
  ),
}));
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: vi.fn(async () => true) }));
vi.mock("@/lib/prescriptionWhatsApp", () => ({ sendPrescriptionOnWhatsApp: vi.fn(async () => ({})), announcePrescriptionSend: vi.fn() }));
Element.prototype.scrollIntoView = vi.fn();

const LIST = {
  id: "rx1", doctor_id: "doc-1", practitioner_id: null, patient_id: null, patient_name: "Meena",
  diagnosis: "Fever", medications: null, notes: null, date: "2026-12-20", created_at: "2026-12-20T10:00:00Z",
  patient_age: 40, patient_weight: null, visit_id: null,
  medicines: [{ name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" }],
  advice: "Rest", diet_advice: null, lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null, template_id: null,
};
const LOCKED = { data: null, error: { message: "RX_ISSUED_LOCKED" } };
const VERSION = { id: "v1", version: 1, snapshot: {}, reason: "Wrong strength", changed_by: "doc-1", created_at: "2026-12-21T20:00:00Z" };

const DOCTORS = [{ id: "pr-a", display_name: "Dr A", is_active: true }, { id: "pr-b", display_name: "Dr B", is_active: true }];
const PATIENTS = [{ id: "p1", name: "Meena", phone: "9000000001" }, { id: "p2", name: "Vikram", phone: "9000000002" }];

let row: Record<string, unknown>;
let detail: Record<string, unknown>;
let updateAnswer: any;
let deleteAnswer: any;

const written = (op: string) =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === op).map((o: any[]) => o[1]));
const amends = () => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "amend_prescription").map((c: any[]) => c[1]);

beforeEach(() => {
  vi.clearAllMocks();
  erx.enabled = true;
  prac.current = null;
  row = LIST;
  detail = { extra: {}, template_snapshot: null, issued_at: "2026-12-20T11:00:00Z", version: 1 };
  updateAnswer = { data: null, error: null };
  deleteAnswer = { data: null, error: null };
  mock.current = createTableMock();
  mock.current.tables.prescriptions = (ops: any[]) => {
    if (ops.some((o) => o[0] === "update")) return updateAnswer;
    if (ops.some((o) => o[0] === "delete")) return deleteAnswer;
    if (ops.some((o) => o[0] === "maybeSingle")) return { data: { ...row, ...detail }, error: null };
    return { data: [row], count: 1, error: null };
  };
  mock.current.rpcs.amend_prescription = () => ({ ok: true, version: 2 });
});

const openSheet = async () => {
  render(<MemoryRouter><PrescriptionsPage /></MemoryRouter>);
  fireEvent.click((await screen.findAllByRole("button", { name: /view prescription for meena/i }))[0]);
  return screen.findByRole("dialog");
};
const openEdit = async (button: RegExp) => {
  const sheet = await openSheet();
  await waitFor(() => expect(within(sheet).getByRole("button", { name: button })).toBeEnabled());
  fireEvent.click(within(sheet).getByRole("button", { name: button }));
  return sheet;
};
const type = (sheet: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(sheet).getByLabelText(label), { target: { value } });
const save = (sheet: HTMLElement) => fireEvent.click(within(sheet).getByRole("button", { name: /save changes/i }));
const reasonDialog = () => screen.findByRole("dialog", { name: "Amend prescription" });
const confirm = (dialog: HTMLElement, reason: string) => {
  fireEvent.change(within(dialog).getByLabelText("Reason for the change"), { target: { value: reason } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save amendment" }));
};

describe("editing an issued prescription", () => {
  it("asks for a reason, refuses a short one, then amends with only the changed whitelisted keys", async () => {
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Viral fever");
    type(sheet, "Age", "41");
    save(sheet);

    const dialog = await reasonDialog();
    confirm(dialog, "  abc  ");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/5 to 300 characters/);
    expect(amends()).toHaveLength(0);

    confirm(dialog, " Wrong diagnosis ");
    await waitFor(() => expect(amends()).toHaveLength(1));
    expect(amends()[0]).toEqual({ _id: "rx1", _patch: { diagnosis: "Viral fever", patient_age: 41 }, _reason: "Wrong diagnosis" });
    expect(written("update")).toHaveLength(0);
    // Back to the read-only view, with the row and its detail read again.
    await waitFor(() => expect(screen.queryByRole("button", { name: /save changes/i })).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog", { name: "Amend prescription" })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalled();
  });

  it("sends every whitelisted field that changed, and a cleared one as null", async () => {
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Viral fever");
    type(sheet, "Age", "41");
    type(sheet, "Complaint", "Fever for 3 days");
    type(sheet, "Lifestyle advice", "Sleep early");
    type(sheet, "Follow-up date", "2026-12-27");
    type(sheet, "Follow-up instructions", "Bring the reports");
    type(sheet, "Weight (kg)", "61.5");
    type(sheet, "General advice", "");
    type(sheet, "Diet advice", "Less sugar");
    fireEvent.click(within(sheet).getByRole("button", { name: /remove|delete/i }));
    save(sheet);
    confirm(await reasonDialog(), "Stopped the medicine");
    await waitFor(() => expect(amends()).toHaveLength(1));
    expect(amends()[0]._patch).toEqual({
      medicines: [], diagnosis: "Viral fever", patient_age: 41, patient_weight: 61.5,
      extra: { sys_complaint: "Fever for 3 days" },
      advice: null, diet_advice: "Less sugar", lifestyle_advice: "Sleep early",
      follow_up_date: "2026-12-27", follow_up_instructions: "Bring the reports",
    });
  });

  it("sends the untouched answers along with the changed one, because extra is replaced as a whole", async () => {
    detail = { ...detail, extra: { sys_complaint: "Fever", sys_symptoms: "Chills", sys_vital_pulse: 88 } };
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Symptoms", "Chills and cough");
    save(sheet);
    confirm(await reasonDialog(), "Added a symptom");
    await waitFor(() => expect(amends()).toHaveLength(1));
    expect(amends()[0]._patch).toEqual({
      extra: { sys_complaint: "Fever", sys_symptoms: "Chills and cough", sys_vital_pulse: 88 },
    });
  });

  // Each case also changes the diagnosis, so without the refusal there would be something to amend.
  describe("never drops a change of a fixed field silently: it is refused before asking for a reason", () => {
    const expectRefused = (sheet: HTMLElement) => {
      type(sheet, "Diagnosis", "Viral fever");
      save(sheet);
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/can't be changed/));
      expect(screen.queryByRole("dialog", { name: "Amend prescription" })).not.toBeInTheDocument();
      expect(amends()).toHaveLength(0);
      expect(written("update")).toHaveLength(0);
    };
    const pickPatient = async (sheet: HTMLElement, option: string) => {
      fireEvent.click(within(sheet).getByRole("combobox", { name: /^Patient(:|$)/ }));
      fireEvent.click(await screen.findByRole("option", { name: option }));
    };

    it("the date", async () => {
      const sheet = await openEdit(/^amend$/i);
      type(sheet, "Date", "2026-12-22");
      expectRefused(sheet);
    });

    it("the name of a patient who is not linked", async () => {
      const sheet = await openEdit(/^amend$/i);
      type(sheet, "Patient Name *", "Meera");
      expectRefused(sheet);
    });

    it("another linked patient", async () => {
      row = { ...LIST, patient_id: "p1" };
      mock.current.tables.patients = { data: PATIENTS, error: null };
      const sheet = await openEdit(/^amend$/i);
      await pickPatient(sheet, "Vikram (9000000002)");
      expect(within(sheet).getByRole("combobox", { name: /^Patient(:|$)/ })).toHaveTextContent("Vikram");
      expectRefused(sheet);
    });

    it("linking a patient of the same name", async () => {
      mock.current.tables.patients = { data: PATIENTS, error: null };
      const sheet = await openEdit(/^amend$/i);
      await pickPatient(sheet, "Meena (9000000001)");
      expectRefused(sheet);
    });

    it("the prescribing doctor, changed by the owner of a multi-doctor clinic", async () => {
      row = { ...LIST, practitioner_id: "pr-a" };
      prac.current = {
        isMulti: true, active: DOCTORS, bookable: DOCTORS, practitioners: DOCTORS,
        byId: (id: string | null) => DOCTORS.find((d) => d.id === id),
      };
      const sheet = await openEdit(/^amend$/i);
      const picker = within(sheet).getByRole("combobox", { name: "Prescribing doctor" });
      expect(picker).toHaveTextContent("Dr A");
      fireEvent.click(picker);
      fireEvent.click(await screen.findByRole("option", { name: /Dr B/ }));
      expect(picker).toHaveTextContent("Dr B");
      expectRefused(sheet);
    });
  });

  it("does not create a version when nothing changed", async () => {
    const sheet = await openEdit(/^amend$/i);
    save(sheet);
    expect(toast.info).toHaveBeenCalledWith("Nothing has changed.");
    expect(screen.queryByRole("dialog", { name: "Amend prescription" })).not.toBeInTheDocument();
  });

  it("keeps the dialog, the reason and the edits when the server refuses", async () => {
    mock.current.rpcs.amend_prescription = () => ({ data: null, error: { message: "FORBIDDEN" } });
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Viral fever");
    save(sheet);
    const dialog = await reasonDialog();
    confirm(dialog, "Wrong diagnosis");
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent(/only the prescribing doctor or the clinic owner/i));
    expect(screen.getByRole("dialog", { name: "Amend prescription" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Reason for the change")).toHaveValue("Wrong diagnosis");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("asks for a reason when it was issued after the sheet was opened", async () => {
    detail = { ...detail, issued_at: null };
    const sheet = await openEdit(/^edit$/i);
    type(sheet, "Diagnosis", "Viral fever");
    updateAnswer = LOCKED;
    detail = { ...detail, issued_at: "2026-12-20T11:00:00Z" };
    save(sheet);
    confirm(await reasonDialog(), "Wrong diagnosis");
    await waitFor(() => expect(amends()).toHaveLength(1));
    expect(amends()[0]._patch).toEqual({ diagnosis: "Viral fever" });
  });
});

describe("a prescription that another device amended", () => {
  const DOSE_1_0_0 = [{ ...LIST.medicines[0], evening: 0 }];
  const CHANGED = /changed on another device/i;

  it("shows, prints and amends the content of the version on the badge, not the older list row", async () => {
    detail = { ...detail, version: 2, medicines: DOSE_1_0_0, diagnosis: "Viral fever" };
    const sheet = await openSheet();
    expect(await within(sheet).findByText("Amended v2")).toBeInTheDocument();
    expect(within(sheet).getByText(/: 1-0-0 /)).toBeInTheDocument();
    expect(within(sheet).queryByText(/: 1-0-1 /)).not.toBeInTheDocument();
    expect(within(sheet).getByText("Viral fever")).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("button", { name: /^amend$/i }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Edit medicine 1" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "3 days" }));
    save(sheet);
    confirm(await reasonDialog(), "Shorter course");
    await waitFor(() => expect(amends()).toHaveLength(1));
    expect(amends()[0]._patch).toEqual({ medicines: [{ ...DOSE_1_0_0[0], durationDays: 3 }] });
  });

  it("reads the version and the content when smart prescribing turns out to be on after the sheet was opened", async () => {
    erx.enabled = false;
    detail = { ...detail, version: 2, medicines: DOSE_1_0_0 };
    const page = () => <MemoryRouter><PrescriptionsPage /></MemoryRouter>;
    const { rerender } = render(page());
    fireEvent.click((await screen.findAllByRole("button", { name: /view prescription for meena/i }))[0]);
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => expect(within(sheet).getByRole("button", { name: /^edit$/i })).toBeEnabled());
    erx.enabled = true;
    rerender(page());
    expect(await within(sheet).findByText("Amended v2")).toBeInTheDocument();
    expect(within(sheet).getByText(/: 1-0-0 /)).toBeInTheDocument();
  });

  it("builds the slip from the newest version even when the sheet was opened before the change", async () => {
    const sheet = await openSheet();
    await within(sheet).findByText("Issued");
    detail = { ...detail, version: 2, diagnosis: "Dengue" };
    fireEvent.click(within(sheet).getByRole("button", { name: /^view$/i }));
    await waitFor(() => expect(document.querySelector("[data-prescription-slip-body]")).toHaveTextContent("Dengue"));
  });

  it("refuses to amend when the version moved while editing, before asking for a reason", async () => {
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Dengue");
    detail = { ...detail, version: 2, medicines: DOSE_1_0_0 };
    save(sheet);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(CHANGED)));
    expect(screen.queryByRole("dialog", { name: "Amend prescription" })).not.toBeInTheDocument();
    // The typed text is still there, and trying again is refused too.
    expect(within(sheet).getByLabelText("Diagnosis")).toHaveValue("Dengue");
    vi.mocked(toast.error).mockClear();
    save(sheet);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(CHANGED)));
    expect(amends()).toHaveLength(0);
    // Leaving the form shows the current version.
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(within(sheet).getByText(/: 1-0-0 /)).toBeInTheDocument();
  });

  it("refuses when the version moved while the reason was being typed", async () => {
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Dengue");
    save(sheet);
    const dialog = await reasonDialog();
    detail = { ...detail, version: 2, medicines: DOSE_1_0_0 };
    confirm(dialog, "Wrong diagnosis");
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent(CHANGED));
    expect(amends()).toHaveLength(0);
  });

  it("refuses when it was edited and then issued elsewhere, which leaves the version at 1", async () => {
    detail = { ...detail, issued_at: null };
    const sheet = await openEdit(/^edit$/i);
    type(sheet, "Diagnosis", "Dengue");
    updateAnswer = LOCKED;
    detail = { ...detail, issued_at: "2026-12-20T11:00:00Z", medicines: DOSE_1_0_0 };
    save(sheet);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(CHANGED)));
    expect(amends()).toHaveLength(0);
  });

  it("does not amend when the current version cannot be read", async () => {
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Dengue");
    const answer = mock.current.tables.prescriptions;
    mock.current.tables.prescriptions = (ops: any[]) =>
      ops.some((o) => o[0] === "maybeSingle") ? { data: null, error: { message: "network" } } : answer(ops);
    save(sheet);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not check/i)));
    expect(screen.queryByRole("dialog", { name: "Amend prescription" })).not.toBeInTheDocument();
  });

  it("shows the new content after an amendment that takes the row out of the list", async () => {
    let listed = true;
    const answer = mock.current.tables.prescriptions;
    mock.current.tables.prescriptions = (ops: any[]) =>
      !listed && ops.some((o) => o[0] === "range") ? { data: [], count: 0, error: null } : answer(ops);
    mock.current.rpcs.amend_prescription = () => {
      listed = false;
      detail = { ...detail, version: 2, diagnosis: "Dengue" };
      return { ok: true, version: 2 };
    };
    const sheet = await openEdit(/^amend$/i);
    type(sheet, "Diagnosis", "Dengue");
    save(sheet);
    confirm(await reasonDialog(), "Wrong diagnosis");
    expect(await within(sheet).findByText("Amended v2")).toBeInTheDocument();
    expect(within(sheet).getByText("Dengue")).toBeInTheDocument();
  });
});

describe("the direct update stays as it was", () => {
  const expectDirect = async () => {
    const sheet = await openEdit(/^edit$/i);
    type(sheet, "Diagnosis", "Viral fever");
    type(sheet, "Date", "2026-12-22");
    save(sheet);
    await waitFor(() => expect(written("update")).toHaveLength(1));
    expect(written("update")[0]).toEqual({
      patient_id: null, patient_name: "Meena", diagnosis: "Viral fever", medicines: LIST.medicines,
      date: "2026-12-22", patient_age: 40, patient_weight: null,
    });
    expect(amends()).toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: "Amend prescription" })).not.toBeInTheDocument();
  };

  it("for a prescription that is not issued", async () => {
    detail = { ...detail, issued_at: null };
    await expectDirect();
  });

  it("with smart prescribing off, even for an issued one", async () => {
    erx.enabled = false;
    await expectDirect();
  });

  it("the detail still opens on a database without the new columns", async () => {
    const answer = mock.current.tables.prescriptions;
    mock.current.tables.prescriptions = (ops: any[]) =>
      ops.some((o) => o[0] === "select" && String(o[1]).includes("issued_at"))
        ? { data: null, error: { code: "42703", message: "column prescriptions.issued_at does not exist" } }
        : answer(ops);
    detail = { extra: {}, template_snapshot: null };
    await openEdit(/^edit$/i);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("badges and version history", () => {
  it("shows Issued and an empty history for an issued prescription that was never amended", async () => {
    const sheet = await openSheet();
    expect(await within(sheet).findByText("Issued")).toBeInTheDocument();
    expect(within(sheet).queryByText(/^Amended/)).not.toBeInTheDocument();
    expect(await within(sheet).findByText("No changes since it was issued.")).toBeInTheDocument();
  });

  it("shows Amended vN and lists version, IST date, who and reason", async () => {
    detail = { ...detail, version: 3 };
    mock.current.tables.prescription_versions = {
      data: [{ ...VERSION, id: "v2", version: 2, reason: "Dose too high", changed_by: "s1" }, VERSION], error: null,
    };
    mock.current.tables.staff_members = { data: [{ id: "s1", staff_name: "Asha" }], error: null };
    const sheet = await openSheet();
    expect(await within(sheet).findByText("Amended v3")).toBeInTheDocument();
    const rows = within(await within(sheet).findByRole("list", { name: "Version history" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    await waitFor(() => expect(rows[0]).toHaveTextContent(/Version 2.*Dec 22, 2026.*Asha.*Dose too high/));
    expect(rows[1]).toHaveTextContent(/Version 1.*Dec 22, 2026.*Clinic owner.*Wrong strength/);
    expect(within(rows[0]).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says so when the history cannot be loaded", async () => {
    mock.current.tables.prescription_versions = { data: null, error: { message: "boom" } };
    const sheet = await openSheet();
    expect(await within(sheet).findByText("Could not load the version history.")).toBeInTheDocument();
  });

  it.each([["not issued", true, null], ["smart prescribing off", false, "2026-12-20T11:00:00Z"]])("shows neither when %s", async (_n, on, issuedAt) => {
    erx.enabled = on as boolean;
    detail = { ...detail, issued_at: issuedAt, version: 2 };
    const sheet = await openSheet();
    await waitFor(() => expect(within(sheet).getByRole("button", { name: /^edit$/i })).toBeEnabled());
    expect(within(sheet).queryByText("Issued")).not.toBeInTheDocument();
    expect(within(sheet).queryByText(/^Amended/)).not.toBeInTheDocument();
    expect(mock.current.opsOf("prescription_versions")).toHaveLength(0);
  });
});

describe("issuing the prescription from the open sheet", () => {
  const press = (root: HTMLElement, name: RegExp | string) => fireEvent.click(within(root).getByRole("button", { name }));
  const issueCalls = () => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "issue_prescription");
  const detailReads = () => mock.current.opsOf("prescriptions").filter((q: any) => q.ops.some((o: any[]) => o[0] === "maybeSingle")).length;

  beforeEach(() => {
    clearErxEnabledCache();
    detail = { ...detail, issued_at: null };
    mock.current.rpcs.clinic_erx_enabled = () => ({ data: erx.enabled, error: null });
    mock.current.rpcs.create_prescription_share = () => ({ data: { token: "tok" }, error: null });
    // The actions do not wait for this call, so it answers after they have finished.
    mock.current.rpcs.issue_prescription = async () => {
      await new Promise((done) => setTimeout(done, 200));
      detail = { ...detail, issued_at: "2026-12-20T11:00:00Z" };
      return { data: { issued: true }, error: null };
    };
  });

  const openUnissued = async () => {
    const sheet = await openSheet();
    await waitFor(() => expect(within(sheet).getByRole("button", { name: /^edit$/i })).toBeEnabled());
    expect(within(sheet).queryByText("Issued")).not.toBeInTheDocument();
    return sheet;
  };
  const expectIssued = async (sheet: HTMLElement) => {
    expect(await within(sheet).findByText("Issued", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: /^amend$/i, hidden: true })).toBeEnabled();
    expect(await within(sheet).findByText("No changes since it was issued.")).toBeInTheDocument();
    expect(issueCalls()).toHaveLength(1);
  };

  it.each([["Download", /^download$/i], ["WhatsApp", /^whatsapp$/i], ["Dispense", "Dispense stub"]])(
    "%s shows the badge, the history and Amend without reopening", async (_n, button) => {
      const sheet = await openUnissued();
      press(sheet, button);
      await expectIssued(sheet);
    });

  it("printing from the preview shows them once the preview is closed", async () => {
    const sheet = await openUnissued();
    press(sheet, /^view$/i);
    await waitFor(() => expect(document.querySelector("[data-prescription-slip-body]")).toBeInTheDocument());
    document.body.classList.add("printing-prescription-slip");
    window.dispatchEvent(new Event("beforeprint"));
    document.body.classList.remove("printing-prescription-slip");
    const preview = document.querySelector("[data-prescription-slip-body]")!.closest('[role="dialog"]') as HTMLElement;
    fireEvent.click(within(preview).getAllByRole("button", { name: /^close$/i })[0]);
    await expectIssued(sheet);
  });

  it("reads nothing again with smart prescribing off", async () => {
    erx.enabled = false;
    const sheet = await openUnissued();
    const before = detailReads();
    press(sheet, "Dispense stub");
    press(sheet, /^whatsapp$/i);
    await new Promise((done) => setTimeout(done, 100));
    expect(detailReads()).toBe(before);
    expect(issueCalls()).toHaveLength(0);
  });
});

describe("deleting prescriptions", () => {
  const removeMeena = async () => {
    render(<MemoryRouter><PrescriptionsPage /></MemoryRouter>);
    fireEvent.click((await screen.findAllByRole("checkbox", { name: "Select prescription for Meena" }))[0]);
    fireEvent.click(screen.getAllByRole("button", { name: /delete selected/i })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Delete 1" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  };

  it("shows the friendly message for an issued one", async () => {
    deleteAnswer = LOCKED;
    await removeMeena();
    expect(toast.error).toHaveBeenCalledWith("This prescription was issued. Use Amend and give a reason.");
  });

  it("keeps the general message for any other failure", async () => {
    deleteAnswer = { data: null, error: { message: "network" } };
    await removeMeena();
    expect(toast.error).toHaveBeenCalledWith("Could not delete prescriptions");
  });
});
