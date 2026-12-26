import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AppointmentsPage from "./AppointmentsPage";

const CLINIC = "11111111-1111-4111-8111-111111111111";
const ONLINE = "22222222-2222-4222-8222-222222222222";

const { rows, h } = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  h: { erx: true, perms: ["prescriptions.create"] as string[], profile: { id: "doctor-1", consultation_fee: 500 } },
}));

Element.prototype.scrollIntoView = vi.fn();

vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: h.erx, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({
    profile: h.profile,
    loading: false, isStaff: false, role: "owner", myPractitionerId: null,
    can: (k: string) => h.perms.includes(k) || k.startsWith("appointments."),
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/usePlanAccess", () => ({
  usePlanAccess: () => ({ isPremium: false, appointmentsCap: 100, appointmentsUsed: 0, nearCap: false, loading: false }),
}));
vi.mock("@/components/VideoConsultationCard", () => ({ default: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => {
  type Chain = Promise<unknown> & Record<string, (...a: unknown[]) => unknown>;
  const chain = (resolved: unknown): Chain =>
    Object.assign(Promise.resolve(resolved), {
      select: () => chain(resolved), eq: () => chain(resolved), in: () => chain(resolved),
      or: () => chain(resolved), neq: () => chain(resolved), order: () => chain(resolved),
      range: () => Promise.resolve(resolved), update: () => chain(resolved),
    }) as unknown as Chain;
  return {
    supabase: {
      from: vi.fn(() => chain({ data: rows, count: rows.length })),
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
      functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    },
  };
});

const appt = (id: string, name: string, type: string) => ({
  id, patient_name: name, patient_phone: "9876543210", patient_age: 30, patient_gender: "female",
  patient_email: null, service_name: "Visit", appointment_type: type, date: "2026-12-24", time_slot: "10:00:00",
  status: "pending", payment_status: "paid", amount: 300, token_number: "ABC1234", chief_complaint: null,
  notes: null, practitioner_id: null,
});

beforeEach(() => {
  h.erx = true;
  h.perms = ["prescriptions.create"];
  rows.splice(0, rows.length, appt(CLINIC, "Asha Rao", "clinic"), appt(ONLINE, "Bina Shah", "online"));
});

const openSheet = async (name: string) => {
  render(<MemoryRouter><AppointmentsPage /></MemoryRouter>);
  const row = (await screen.findAllByLabelText(`View appointment for ${name}`))[0];
  fireEvent.click(row);
  await screen.findByRole("dialog");
};

describe("AppointmentsPage write prescription", () => {
  it("links the appointment from the detail sheet", async () => {
    await openSheet("Asha Rao");
    const link = await screen.findByRole("link", { name: /write prescription/i });
    expect(link).toHaveAttribute("href", `/admin/prescriptions?new=1&appointment=${CLINIC}`);
  });

  it("adds video consult mode for an online appointment", async () => {
    await openSheet("Bina Shah");
    const link = await screen.findByRole("link", { name: /write prescription/i });
    expect(link).toHaveAttribute("href", `/admin/prescriptions?new=1&appointment=${ONLINE}&consult=video`);
  });

  it("is hidden when smart prescribing is off", async () => {
    h.erx = false;
    await openSheet("Asha Rao");
    expect(screen.queryByRole("link", { name: /write prescription/i })).toBeNull();
  });

  it("is hidden without prescriptions.create", async () => {
    h.perms = [];
    await openSheet("Asha Rao");
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: /write prescription/i })).toBeNull();
  });
});
