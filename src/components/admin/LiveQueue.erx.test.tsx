import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import LiveQueue from "./LiveQueue";

const SERVING = "11111111-1111-4111-8111-111111111111";
const DONE = "22222222-2222-4222-8222-222222222222";

const { rows, h } = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  h: { erx: true, perms: ["prescriptions.create"] as string[] },
}));

Element.prototype.scrollIntoView = vi.fn();

vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: h.erx, loading: false }) }));
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({
    practitioners: [], active: [], bookable: [], primary: null, byId: () => undefined,
    access: { enabled: false, has_feature: false }, isMulti: false, loading: false, refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({
    role: "owner", myPractitionerId: null, isStaff: false,
    can: (k: string) => h.perms.includes(k) || k.startsWith("appointments."),
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => {
  type Chain = Promise<unknown> & { eq: () => Chain; order: () => Chain };
  const chain = (): Chain => {
    const result = Promise.resolve({ data: rows, error: null });
    return Object.assign(result, { eq: () => chain(), order: () => chain() }) as Chain;
  };
  return {
    supabase: {
      from: vi.fn(() => ({ select: () => chain() })),
      rpc: vi.fn().mockResolvedValue({ data: { ok: true }, error: null }),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
    },
  };
});

const base = {
  service_name: "Clinic Visit", payment_method: null, amount: 300, time_slot: null,
  created_at: "2026-10-28T15:30:00Z", sort_time: "10:00:00", serving_started_at: null, skipped_at: null, completed_at: null,
  priority: 0, priority_reason: null, appointment_type: "clinic", payment_status: "paid",
};

beforeEach(() => {
  h.erx = true;
  h.perms = ["prescriptions.create"];
  rows.splice(0, rows.length,
    { ...base, id: SERVING, patient_name: "Asha Rao", status: "confirmed", queue_number: 1, serving_started_at: new Date().toISOString() },
    { ...base, id: DONE, patient_name: "Bina Shah", status: "completed", queue_number: 2, completed_at: new Date().toISOString() },
  );
});

const show = async () => {
  render(<MemoryRouter><LiveQueue doctorId="d1" canAct /></MemoryRouter>);
  await screen.findByText("Asha Rao");
};

describe("LiveQueue write prescription", () => {
  it("links the serving patient and done rows to the prefilled form", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: /done today/i }));
    await waitFor(() => expect(screen.getAllByRole("link", { name: /write prescription/i })).toHaveLength(2));
    const hrefs = screen.getAllByRole("link", { name: /write prescription/i }).map((l) => l.getAttribute("href"));
    expect(hrefs).toContain(`/admin/prescriptions?new=1&appointment=${SERVING}`);
    expect(hrefs).toContain(`/admin/prescriptions?new=1&appointment=${DONE}`);
  });

  it("is hidden when smart prescribing is off", async () => {
    h.erx = false;
    await show();
    expect(screen.queryByRole("link", { name: /write prescription/i })).toBeNull();
  });

  it("is hidden without prescriptions.create", async () => {
    h.perms = [];
    await show();
    expect(screen.queryByRole("link", { name: /write prescription/i })).toBeNull();
  });
});
