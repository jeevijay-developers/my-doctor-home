import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AppointmentsPage from "./AppointmentsPage";

const { h, profile, row } = vi.hoisted(() => ({
  h: { canEdit: true, status: "pending" },
  profile: { id: "doctor-1", consultation_fee: 500 },
  row: {
    id: "appt-1", doctor_id: "doctor-1", patient_name: "Ravi Kumar", patient_phone: "9876543210", patient_age: 40,
    patient_gender: null, patient_email: null, service_name: "Clinic Visit", appointment_type: "clinic",
    date: "2026-10-29", time_slot: null, status: "pending", payment_status: "paid", amount: 300,
    token_number: "TABCDEFG", chief_complaint: null, notes: null, queue_number: 1, sort_time: "10:00:00",
    created_at: "2026-10-29T04:30:00Z", reschedule_count: 0, zoom_meeting_id: null, payment_method: null,
  } as Record<string, unknown>,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile, loading: false, isStaff: false, can: (k: string) => (k === "appointments.edit" ? h.canEdit : true), refetch: vi.fn() }),
}));
vi.mock("@/hooks/usePlanAccess", () => ({
  usePlanAccess: () => ({ isPremium: false, appointmentsCap: 100, appointmentsUsed: 0, nearCap: false, loading: false }),
}));
vi.mock("./appointments/RecordVitalsDialog", () => ({
  default: (p: { appointmentId: string; patientName: string }) => <div role="dialog" aria-label="vitals dialog">{p.appointmentId}:{p.patientName}</div>,
}));
vi.mock("@/integrations/supabase/client", () => {
  const chain = (resolved: any): any =>
    Object.assign(Promise.resolve(resolved), {
      select: () => chain(resolved), eq: () => chain(resolved), in: () => chain(resolved), or: () => chain(resolved),
      neq: () => chain(resolved), order: () => chain(resolved), range: () => Promise.resolve(resolved),
    });
  return {
    supabase: {
      from: vi.fn(() => chain({ data: [{ ...row, status: h.status }], count: 1, error: null })),
      rpc: () => Promise.resolve({ data: null, error: null }),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
      functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    },
  };
});

const openMenu = async () => {
  render(<MemoryRouter><AppointmentsPage /></MemoryRouter>);
  const [trigger] = await screen.findAllByRole("button", { name: /actions for ravi kumar/i });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
};

beforeEach(() => { h.canEdit = true; h.status = "pending"; });

describe("AppointmentsPage - Record vitals", () => {
  it("offers Record vitals in the row menu and opens the dialog", async () => {
    await openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: /record vitals/i }));
    expect(await screen.findByText(/appt-1:Ravi Kumar/)).toBeInTheDocument();
  });

  it("offers it in the detail panel too", async () => {
    render(<MemoryRouter><AppointmentsPage /></MemoryRouter>);
    const [rowEl] = await screen.findAllByLabelText(/view appointment for ravi kumar/i);
    fireEvent.click(rowEl);
    fireEvent.click(await screen.findByRole("button", { name: /record vitals/i }));
    expect(await screen.findByText(/appt-1:Ravi Kumar/)).toBeInTheDocument();
  });

  it("is hidden without appointments.edit", async () => {
    h.canEdit = false;
    render(<MemoryRouter><AppointmentsPage /></MemoryRouter>);
    const [rowEl] = await screen.findAllByLabelText(/view appointment for ravi kumar/i);
    fireEvent.click(rowEl);
    await screen.findAllByText("Clinic Visit");
    expect(screen.queryByRole("button", { name: /record vitals/i })).not.toBeInTheDocument();
  });

  it.each(["cancelled", "no_show"])("is hidden for a %s appointment", async (status) => {
    h.status = status;
    render(<MemoryRouter><AppointmentsPage /></MemoryRouter>);
    const [rowEl] = await screen.findAllByLabelText(/view appointment for ravi kumar/i);
    fireEvent.click(rowEl);
    await screen.findAllByText("Clinic Visit");
    expect(screen.queryByRole("button", { name: /record vitals/i })).not.toBeInTheDocument();
  });
});
