import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import NewAppointmentDialog from "./NewAppointmentDialog";

const { h, toast } = vi.hoisted(() => ({
  h: { inserts: [] as unknown[], apptId: "new-1" as string | null, record: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("sonner", () => ({ toast }));
vi.mock("../PatientVitalsFields", () => ({
  default: (p: { onChange: (v: Record<string, string>) => void }) => (
    <button type="button" onClick={() => p.onChange({ age: "30", gender: "male", weight: "60" })}>fill intake</button>
  ),
}));
vi.mock("@/hooks/useSlotAvailability", () => ({ useSlotAvailability: () => ({ isFull: () => false }) }));
vi.mock("@/lib/rx/recordVitals", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rx/recordVitals")>("@/lib/rx/recordVitals");
  return { ...actual, recordAppointmentVitals: (...a: unknown[]) => h.record(...a) };
});
vi.mock("@/integrations/supabase/client", () => {
  const builder = (table: string): any => {
    const b: any = {
      select: () => b, eq: () => b, neq: () => b,
      insert: (row: unknown) => { h.inserts.push(row); return Promise.resolve({ error: null }); },
      maybeSingle: () => Promise.resolve({ data: h.apptId ? { id: h.apptId } : null, error: null }),
      then: (res: (v: unknown) => unknown) => res({ data: [], count: 0, error: null }),
    };
    return b;
  };
  return { supabase: { from: (t: string) => builder(t), rpc: () => Promise.resolve({ data: [], error: null }), channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: vi.fn() } };
});

const open = async (onSaved = vi.fn()) => {
  render(
    <NewAppointmentDialog
      profile={{ id: "d1", consultation_fee: 300 }} writeDisabled={false} isMulti={false} byId={() => null}
      primaryId={null} getDefaultPractitionerId={() => null} onSaved={onSaved}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /new appointment/i }));
  await screen.findByText("Add Appointment", { selector: "h2" });
  fireEvent.change(screen.getByLabelText(/patient name/i), { target: { value: "Ravi Kumar" } });
  fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: "9876543210" } });
  fireEvent.change(screen.getByLabelText(/reason for visit/i), { target: { value: "Fever" } });
  fireEvent.click(screen.getByRole("button", { name: "fill intake" }));
  return onSaved;
};
const fillVitals = () => {
  fireEvent.click(screen.getByRole("button", { name: /vitals \(optional\)/i }));
  fireEvent.change(screen.getByLabelText(/pulse/i), { target: { value: "72" } });
};
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Add Appointment" }));

beforeEach(() => {
  h.inserts.length = 0; h.apptId = "new-1"; h.record.mockReset().mockResolvedValue({ ok: true, row: {} });
  toast.success.mockReset(); toast.error.mockReset(); toast.warning.mockReset();
});

describe("NewAppointmentDialog - optional vitals", () => {
  it("books without calling the vitals RPC when the section is left empty", async () => {
    const onSaved = await open();
    submit();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.record).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Appointment added");
  });

  it("records the vitals right after the booking when filled", async () => {
    const onSaved = await open();
    fillVitals();
    submit();
    await waitFor(() => expect(h.record).toHaveBeenCalledWith("new-1", { pulse: 72 }));
    expect(onSaved).toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("keeps the booking and warns when the vitals could not be saved", async () => {
    h.record.mockResolvedValue({ ok: false, code: "FORBIDDEN", message: "no" });
    const onSaved = await open();
    fillVitals();
    submit();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("Booked, but vitals not saved. Add them from the appointment."));
    expect(h.inserts).toHaveLength(1);
    expect(onSaved).toHaveBeenCalled();
  });

  it("warns (and does not undo the booking) when the new appointment cannot be found again", async () => {
    h.apptId = null;
    await open();
    fillVitals();
    submit();
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(h.record).not.toHaveBeenCalled();
    expect(h.inserts).toHaveLength(1);
  });

  it("refuses to book while a vital is invalid", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /vitals \(optional\)/i }));
    fireEvent.change(screen.getByLabelText(/temperature/i), { target: { value: "37.5" } });
    submit();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(h.inserts).toHaveLength(0);
  });
});
