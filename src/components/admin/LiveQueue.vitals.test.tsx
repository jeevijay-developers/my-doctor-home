import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import LiveQueue from "./LiveQueue";

const { rows, h } = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  h: { profile: null as any },
}));

Element.prototype.scrollIntoView = vi.fn();
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ practitioners: [], active: [], bookable: [], primary: null, byId: () => null, access: {}, isMulti: false, loading: false, refetch: vi.fn() }),
}));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => h.profile }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./appointments/RecordVitalsDialog", () => ({
  default: (p: { appointmentId: string; patientName: string; onSaved: () => void; onOpenChange: (o: boolean) => void }) => (
    <div role="dialog" aria-label="vitals dialog">
      {p.appointmentId}:{p.patientName}
      <button onClick={() => { p.onSaved(); p.onOpenChange(false); }}>mock save</button>
    </div>
  ),
}));
vi.mock("@/integrations/supabase/client", () => {
  const chain = (): any => Object.assign(Promise.resolve({ data: rows, error: null }), { eq: () => chain(), order: () => chain() });
  return {
    supabase: {
      from: vi.fn(() => ({ select: () => chain() })),
      rpc: vi.fn().mockResolvedValue({ data: { ok: true }, error: null }),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
    },
  };
});

const row = (id: string, name: string, n: number, over: Record<string, unknown> = {}) => ({
  id, patient_name: name, queue_number: n, sort_time: `21:${10 + n}:00`, service_name: "Visit", payment_method: null, amount: 300,
  time_slot: null, created_at: "2026-10-28T15:30:00Z", serving_started_at: null, skipped_at: null, completed_at: null,
  priority: 0, priority_reason: null, appointment_type: "clinic", status: "pending", payment_status: "paid", ...over,
});

beforeEach(() => {
  h.profile = { role: "owner", myPractitionerId: null, isStaff: false, can: () => true };
  rows.splice(0, rows.length, row("w1", "Meena Waiting", 3));
});

describe("LiveQueue vitals", () => {
  it("opens the dialog from a waiting row and shows 'Vitals taken' after saving", async () => {
    render(<LiveQueue doctorId="d1" canAct />);
    fireEvent.click(await screen.findByRole("button", { name: /vitals for meena waiting/i }));
    expect(await screen.findByText(/w1:Meena Waiting/)).toBeInTheDocument();
    expect(screen.queryByText("Vitals taken")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "mock save" }));
    await waitFor(() => expect(screen.getByText("Vitals taken")).toBeInTheDocument());
    expect(screen.queryByRole("dialog", { name: "vitals dialog" })).not.toBeInTheDocument();
  });

  it("is hidden when the person cannot edit appointments", async () => {
    render(<LiveQueue doctorId="d1" canAct={false} />);
    await screen.findByText("Meena Waiting");
    expect(screen.queryByRole("button", { name: /vitals for/i })).not.toBeInTheDocument();
  });

  it("is disabled in the read-only grace period", async () => {
    render(<LiveQueue doctorId="d1" canAct writeDisabled />);
    const btn = await screen.findByRole("button", { name: /vitals for meena waiting/i });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });
});
