/* eslint-disable @typescript-eslint/no-explicit-any */
// The side panel's share status and Revoke, and the slip preview's accessible title.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createTableMock } from "@/test/tableMock";
import PrescriptionDetailSheet from "./PrescriptionDetailSheet";
import PrescriptionSlip from "../PrescriptionSlip";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1" } }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("./DispenseButton", () => ({ DispenseButton: () => null }));

const RX = {
  id: "rx1", doctor_id: "doc-1", practitioner_id: null, patient_id: null, patient_name: "Meena",
  diagnosis: "Fever", medications: null, notes: null, date: "2026-12-20", created_at: "2026-12-20T10:00:00Z",
  patient_age: 40, patient_weight: null, visit_id: null, medicines: [], advice: null, diet_advice: null,
  lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null, template_id: null,
};
const SHARE = {
  created_at: "2026-12-21T06:00:00Z", expires_at: "2099-01-20T06:00:00Z", revoked_at: null as string | null,
  view_count: 0, first_viewed_at: null as string | null,
};

let share: typeof SHARE | null;

beforeEach(() => {
  vi.clearAllMocks();
  share = { ...SHARE };
  mock.current = createTableMock();
  mock.current.tables.prescription_shares = () => ({ data: share, error: null });
  mock.current.rpcs.revoke_prescription_share = () => {
    share = { ...SHARE, revoked_at: "2026-12-22T06:00:00Z" };
    return { data: null, error: null };
  };
});

const sheet = (onWhatsApp: () => void | Promise<unknown> = vi.fn()) => (
  <PrescriptionDetailSheet
    viewing={RX as any} onClose={vi.fn()} clinicId="doc-1" isMulti={false} byId={() => undefined}
    can={() => true} canChangeRx={() => true} ownerEditsDoctor={false} writeDisabled={false} erxEnabled={false}
    onView={vi.fn()} onDownload={vi.fn()} onWhatsApp={onWhatsApp} onReloadDetail={vi.fn()} onReload={vi.fn()}
  />
);

describe("PrescriptionDetailSheet sharing", () => {
  it("shows when the link was shared and that the patient has not opened it", async () => {
    render(sheet());
    expect(await screen.findByText("Shared 21 Dec 2026 · Not opened yet")).toBeInTheDocument();
  });

  it("shows when the patient opened it", async () => {
    share = { ...SHARE, view_count: 2, first_viewed_at: "2026-12-22T06:00:00Z" };
    render(sheet());
    expect(await screen.findByText("Shared 21 Dec 2026 · Viewed by patient on 22 Dec 2026")).toBeInTheDocument();
  });

  it("revokes a live link", async () => {
    render(sheet());
    fireEvent.click(await screen.findByRole("button", { name: /revoke/i }));
    expect(await screen.findByText("Link revoked")).toBeInTheDocument();
    expect(mock.current.rpc).toHaveBeenCalledWith("revoke_prescription_share", { _prescription_id: "rx1" });
    expect(screen.queryByRole("button", { name: /revoke/i })).not.toBeInTheDocument();
  });

  it("reads the status again after sharing from the panel", async () => {
    share = null;
    render(sheet(async () => { share = { ...SHARE }; }));
    await waitFor(() => expect(mock.current.opsOf("prescription_shares").length).toBe(1));
    expect(screen.queryByRole("button", { name: /revoke/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    expect(await screen.findByRole("button", { name: /revoke/i })).toBeInTheDocument();
  });
});

describe("slip preview dialog", () => {
  it("has an accessible title and logs no console error", () => {
    const error = vi.spyOn(console, "error");
    const warn = vi.spyOn(console, "warn");
    render(
      <PrescriptionSlip open onClose={vi.fn()} onDownload={vi.fn()} profile={{ full_name: "Dr Test" } as any}
        prescription={{ ...RX, medicines: [] } as any} />,
    );
    expect(screen.getByRole("dialog", { name: "Prescription preview" })).toBeInTheDocument();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});
