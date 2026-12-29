/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { defaultTemplateConfig } from "@/lib/prescriptionTemplate/defaults";
import { istDayKey } from "@/lib/istDate";
import { createTableMock } from "@/test/tableMock";
import { openNewRx } from "@/test/renderNewRx";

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

const APPT = "11111111-1111-4111-8111-111111111111";
const PAT = "22222222-2222-4222-8222-222222222222";
const URL = `/admin/prescriptions/new?appointment=${APPT}`;
const TODAY = istDayKey(new Date());

const savedRows = () =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));
const save = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /save prescription/i }));
  await waitFor(() => expect(savedRows()).toHaveLength(1));
  return savedRows()[0];
};
const byAppt = (ops: any[]) => ops.some((o) => o[0] === "eq" && o[1] === "appointment_id");
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

const appt = (extra: Record<string, unknown> = {}) => ({
  data: { id: APPT, patient_id: PAT, patient_name: "Aaryan", patient_age: 34, patient_weight: 62.5, practitioner_id: null, appointment_type: "in_clinic", status: "confirmed", chief_complaint: "Fever for 3 days", ...extra },
  error: null,
});
const setTemplate = (mutate: (c: ReturnType<typeof defaultTemplateConfig>) => void) => {
  const cfg = defaultTemplateConfig();
  mutate(cfg);
  mock.current.tables.prescription_templates = {
    data: [{ id: "t1", doctor_id: "doc-1", practitioner_id: null, name: "T", preset: "general", config: cfg, is_default: true, sort_order: 0 }], error: null,
  };
};

describe("New prescription - autofill from the appointment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    erx.enabled = true;
    mock.current = createTableMock();
    mock.current.tables.appointments = appt();
    mock.current.tables.patients = { data: [{ id: PAT, name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }], error: null };
    mock.current.tables.patient_visits = { data: [], error: null };
    mock.current.tables.patient_vitals = { data: null, error: null };
    mock.current.tables.prescriptions = (ops: any[]) =>
      ops.some((o) => o[0] === "insert")
        ? { data: { id: "rx1", patient_id: PAT, patient_name: "Aaryan", date: TODAY, medicines: [] }, error: null }
        : { data: [], count: 0, error: null };
  });

  describe("consultation type", () => {
    it("starts as In person without any link, and saves it", async () => {
      await openNewRx("/admin/prescriptions/new");
      expect(screen.getByRole("combobox", { name: /consultation type/i })).toHaveTextContent("In person");
      fireEvent.change(screen.getByLabelText(/patient name/i), { target: { value: "Walk In" } });
      expect(await save()).toMatchObject({ consult_mode: "in_person" });
    });

    it("the default does not make the form look unsaved", async () => {
      await openNewRx("/admin/prescriptions/new");
      fireEvent.click(screen.getByRole("link", { name: /back to prescriptions/i }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/admin\/prescriptions$/));
      expect(screen.queryByText("Leave without saving?")).not.toBeInTheDocument();
    });

    it("an online appointment still wins (Video)", async () => {
      mock.current.tables.appointments = appt({ appointment_type: "online" });
      await openNewRx(URL);
      expect(screen.getByRole("combobox", { name: /consultation type/i })).toHaveTextContent("Video");
    });

    it("is not offered, and nothing saved, when smart prescribing is off", async () => {
      erx.enabled = false;
      await openNewRx("/admin/prescriptions/new");
      expect(screen.queryByRole("combobox", { name: /consultation type/i })).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(/patient name/i), { target: { value: "Walk In" } });
      expect(await save()).not.toHaveProperty("consult_mode");
    });
  });

  describe("complaint and symptoms", () => {
    it("fills the complaint from the appointment and says where it came from", async () => {
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      expect(screen.getByText(/From the appointment/)).toBeInTheDocument();
      expect(screen.queryByText(/Filled in from this patient's visit/)).not.toBeInTheDocument();
      expect((await save()).extra).toMatchObject({ sys_complaint: "Fever for 3 days" });
    });

    it("takes the symptoms (and the complaint when the appointment has none) from the visit linked to the appointment", async () => {
      mock.current.tables.appointments = appt({ chief_complaint: null });
      mock.current.tables.patient_visits = (ops: any[]) =>
        ({ data: byAppt(ops) ? [{ reason_for_visit: "Cough", symptoms: "Dry cough", diagnosis: "" }] : [], error: null });
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Cough"));
      expect(screen.getByLabelText("Symptoms")).toHaveValue("Dry cough");
    });

    it("reads the visit and the vitals once each, filtered to this appointment and clinic", async () => {
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      const visits = mock.current.opsOf("patient_visits").filter((q: any) => mock.current.hasOp(q, "eq", "appointment_id", APPT));
      expect(visits).toHaveLength(1);
      expect(mock.current.hasOp(visits[0], "eq", "doctor_id", "doc-1")).toBe(true);
      expect(mock.current.opsOf("patient_vitals")).toHaveLength(1);
    });

    it("typing over it keeps the typed text", async () => {
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      fireEvent.change(field("Complaint"), { target: { value: "Fever and rash" } });
      expect((await save()).extra).toMatchObject({ sys_complaint: "Fever and rash" });
    });

    it("another patient removes it", async () => {
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      fireEvent.click(screen.getByRole("button", { name: /clear patient/i }));
      await waitFor(() => expect(field("Complaint")).toHaveValue(""));
      expect(screen.queryByText(/From the appointment/)).not.toBeInTheDocument();
    });

    it("a template that does not ask for the complaint ignores it", async () => {
      setTemplate((c) => { c.blocks = c.blocks.map((b) => (b.type === "patient_info" ? { ...b, fields: b.fields.filter((f) => f !== "complaint") } : b)); });
      await openNewRx(URL);
      await waitFor(() => expect(screen.getByLabelText("Age")).toHaveValue("34"));
      expect(screen.queryByLabelText("Complaint")).not.toBeInTheDocument();
      expect(await save()).not.toHaveProperty("extra");
    });

    it("a cancelled appointment brings no complaint, vitals or diagnosis", async () => {
      mock.current.tables.appointments = appt({ status: "cancelled" });
      mock.current.tables.patient_vitals = { data: { pulse: 80, recorded_date: TODAY }, error: null };
      mock.current.tables.patient_visits = (ops: any[]) =>
        ({ data: byAppt(ops) ? [{ reason_for_visit: "x", symptoms: "y", diagnosis: "Flu" }] : [], error: null });
      await openNewRx(URL);
      await waitFor(() => expect(screen.getByLabelText("Age")).toHaveValue("34"));
      expect(field("Complaint")).toHaveValue("");
      expect(field("Pulse (bpm)")).toHaveValue("");
      expect(field("Diagnosis")).toHaveValue("");
    });

    it("an appointment of another clinic is not found: blank form, toast, nothing filled", async () => {
      mock.current.tables.appointments = { data: null, error: null };
      mock.current.tables.patient_vitals = { data: { pulse: 80, recorded_date: TODAY }, error: null };
      await openNewRx(URL);
      expect(toast.error).toHaveBeenCalledWith("Could not load the appointment. Choose the patient below.");
      expect(field("Complaint")).toHaveValue("");
      expect(field("Pulse (bpm)")).toHaveValue("");
    });

    it("a failing visit or vitals read does not block the form, and shows no toast", async () => {
      mock.current.tables.patient_visits = () => ({ data: null, error: { message: "denied" } });
      mock.current.tables.patient_vitals = () => { throw new Error("boom"); };
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("with smart prescribing off the link is ignored (nothing is read)", async () => {
      erx.enabled = false;
      await openNewRx(URL);
      expect(field("Complaint")).toHaveValue("");
      expect(mock.current.opsOf("appointments")).toHaveLength(0);
    });
  });

  describe("vitals recorded at the appointment", () => {
    const vitalsRow = (extra: Record<string, unknown> = {}) => ({
      blood_pressure: "120/80", pulse: 72, temperature: 98.6, spo2: 98, respiratory_rate: 16, height: 170, weight: 65, bmi: 22.5,
      recorded_date: TODAY, created_at: "2026-12-29T05:12:00Z", ...extra,
    });

    it("fills the Vitals card, says when they were recorded, and saves them under the sys_vital keys", async () => {
      mock.current.tables.patient_vitals = { data: vitalsRow(), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Pulse (bpm)")).toHaveValue("72"));
      expect(field("Blood pressure (mmHg)")).toHaveValue("120/80");
      expect(field("Temperature (°F)")).toHaveValue("98.6");
      expect(screen.getByText(/From the appointment, vitals recorded 10:42/)).toBeInTheDocument();
      expect((await save()).extra).toMatchObject({ sys_vital_pulse: 72, sys_vital_blood_pressure: "120/80", sys_vital_temperature: 98.6 });
    });

    it("drops values the form would refuse (Celsius-looking temperature) and keeps the rest", async () => {
      mock.current.tables.patient_vitals = { data: vitalsRow({ temperature: 37.5 }), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Pulse (bpm)")).toHaveValue("72"));
      expect(field("Temperature (°F)")).toHaveValue("");
    });

    it("vitals recorded on an earlier day are ignored", async () => {
      mock.current.tables.patient_vitals = { data: vitalsRow({ recorded_date: "2026-01-01" }), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      expect(field("Pulse (bpm)")).toHaveValue("");
    });

    it("only the vitals the template offers are filled and saved", async () => {
      setTemplate((c) => { c.blocks = c.blocks.map((b) => (b.type === "vitals" ? { ...b, fields: ["pulse"] } : b)); });
      mock.current.tables.patient_vitals = { data: vitalsRow(), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Pulse (bpm)")).toHaveValue("72"));
      expect(screen.queryByLabelText("Temperature (°F)")).not.toBeInTheDocument();
      const extra = (await save()).extra;
      expect(Object.keys(extra).filter((k) => k.startsWith("sys_vital_"))).toEqual(["sys_vital_pulse"]);
    });

    it("a template with the vitals section off gets none", async () => {
      setTemplate((c) => { c.blocks = c.blocks.map((b) => (b.type === "vitals" ? { ...b, enabled: false } : b)); });
      mock.current.tables.patient_vitals = { data: vitalsRow(), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Complaint")).toHaveValue("Fever for 3 days"));
      expect((await save()).extra).toEqual({ sys_complaint: "Fever for 3 days" });
    });

    it("another patient removes them", async () => {
      mock.current.tables.patient_vitals = { data: vitalsRow(), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Pulse (bpm)")).toHaveValue("72"));
      fireEvent.click(screen.getByRole("button", { name: /clear patient/i }));
      await waitFor(() => expect(field("Pulse (bpm)")).toHaveValue(""));
    });

    it("typed values stay and are not overwritten", async () => {
      mock.current.tables.patient_vitals = { data: vitalsRow(), error: null };
      await openNewRx(URL);
      await waitFor(() => expect(field("Pulse (bpm)")).toHaveValue("72"));
      fireEvent.change(field("Pulse (bpm)"), { target: { value: "90" } });
      expect((await save()).extra).toMatchObject({ sys_vital_pulse: 90 });
    });

    it("falls back to the visit's vitals for what the appointment did not record", async () => {
      mock.current.tables.patient_vitals = (ops: any[]) =>
        byAppt(ops)
          ? { data: { pulse: 72, recorded_date: TODAY }, error: null }
          : { data: [{ pulse: 55, spo2: 97 }], error: null };
      mock.current.tables.patient_visits = (ops: any[]) =>
        ({ data: byAppt(ops) ? [] : [{ id: "v1", reason_for_visit: "", symptoms: "" }], error: null });
      await openNewRx(URL);
      await waitFor(() => expect(field("SpO2 (%)")).toHaveValue("97"));
      expect(field("Pulse (bpm)")).toHaveValue("72"); // the appointment wins
    });
  });

  describe("diagnosis", () => {
    it("is filled only from a visit linked to this appointment", async () => {
      mock.current.tables.patient_visits = (ops: any[]) =>
        ({ data: byAppt(ops) ? [{ reason_for_visit: "", symptoms: "", diagnosis: "Viral fever" }] : [], error: null });
      await openNewRx(URL);
      await waitFor(() => expect(field("Diagnosis")).toHaveValue("Viral fever"));
      expect((await save()).diagnosis).toBe("Viral fever");
    });

    it("is not brought along to another patient", async () => {
      mock.current.tables.patient_visits = (ops: any[]) =>
        ({ data: byAppt(ops) ? [{ reason_for_visit: "", symptoms: "", diagnosis: "Viral fever" }] : [], error: null });
      await openNewRx(URL);
      await waitFor(() => expect(field("Diagnosis")).toHaveValue("Viral fever"));
      fireEvent.click(screen.getByRole("button", { name: /clear patient/i }));
      await waitFor(() => expect(field("Diagnosis")).toHaveValue(""));
    });

    it("the form with only an appointment diagnosis is not 'unsaved'", async () => {
      mock.current.tables.patient_visits = (ops: any[]) =>
        ({ data: byAppt(ops) ? [{ reason_for_visit: "", symptoms: "", diagnosis: "Viral fever" }] : [], error: null });
      await openNewRx(URL);
      await waitFor(() => expect(field("Diagnosis")).toHaveValue("Viral fever"));
      fireEvent.click(screen.getByRole("link", { name: /back to prescriptions/i }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/admin\/prescriptions$/));
    });

    describe("last-time chip", () => {
      const daysAgo = (n: number) => istDayKey(new Date(Date.now() - n * 86_400_000));
      const withLast = (date: string, diagnosis = "Acute bronchitis") => {
        mock.current.tables.prescriptions = (ops: any[]) =>
          ops.some((o) => o[0] === "insert")
            ? { data: { id: "rx1", patient_id: PAT, patient_name: "Aaryan", date: TODAY, medicines: [] }, error: null }
            : { data: [{ id: "r0", date, diagnosis, medicines: [] }], count: 1, error: null };
      };
      beforeEach(() => { mock.current.tables.appointments = { data: [], error: null }; });
      const choosePatient = async () => {
        fireEvent.click(await screen.findByRole("combobox", { name: /^patient(:|$)/i }));
        fireEvent.click(await screen.findByRole("option", { name: "Aaryan (8871876376)" }, { timeout: 4000 }));
      };

      it("offers it for a recent prescription and fills the field only when tapped", async () => {
        withLast(daysAgo(10));
        await openNewRx("/admin/prescriptions/new");
        await choosePatient();
        const chip = await screen.findByLabelText("Last diagnosis");
        expect(chip).toHaveTextContent("Last time: Acute bronchitis");
        expect(field("Diagnosis")).toHaveValue("");
        fireEvent.click(within(chip).getByRole("button", { name: "Use" }));
        expect(field("Diagnosis")).toHaveValue("Acute bronchitis");
        expect(screen.queryByLabelText("Last diagnosis")).not.toBeInTheDocument();
      });

      it("is not offered when the last prescription is older than 90 days", async () => {
        withLast(daysAgo(120));
        await openNewRx("/admin/prescriptions/new");
        await choosePatient();
        await waitFor(() => expect(field("Age")).toHaveValue("34"));
        expect(screen.queryByLabelText("Last diagnosis")).not.toBeInTheDocument();
      });

      it("disappears once the doctor types a diagnosis", async () => {
        withLast(daysAgo(10));
        await openNewRx("/admin/prescriptions/new");
        await choosePatient();
        await screen.findByLabelText("Last diagnosis");
        fireEvent.change(field("Diagnosis"), { target: { value: "Fever" } });
        expect(screen.queryByLabelText("Last diagnosis")).not.toBeInTheDocument();
      });

      it("is not offered with smart prescribing off", async () => {
        erx.enabled = false;
        withLast(daysAgo(10));
        await openNewRx("/admin/prescriptions/new");
        await choosePatient();
        await waitFor(() => expect(field("Age")).toHaveValue("34"));
        expect(screen.queryByLabelText("Last diagnosis")).not.toBeInTheDocument();
      });
    });
  });
});
