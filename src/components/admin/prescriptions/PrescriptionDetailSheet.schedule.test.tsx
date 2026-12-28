/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { createTableMock } from "@/test/tableMock";
import PrescriptionDetailSheet from "./PrescriptionDetailSheet";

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
const sheet = (extra: unknown) => (
  <PrescriptionDetailSheet
    viewing={{ ...RX, extra } as any} onClose={vi.fn()} clinicId="doc-1" isMulti={false} byId={() => undefined}
    can={() => true} canChangeRx={() => true} ownerEditsDoctor={false} writeDisabled={false} erxEnabled={false}
    onView={vi.fn()} onDownload={vi.fn()} onWhatsApp={vi.fn()} onReloadDetail={vi.fn()} onReload={vi.fn()}
  />
);

beforeEach(() => { mock.current = createTableMock(); });

describe("PrescriptionDetailSheet patient schedule line", () => {
  it("shows the chosen languages", async () => {
    render(sheet({ sys_schedule: "both" }));
    expect(await screen.findByText("Patient schedule: English + Hindi")).toBeInTheDocument();
  });
  it("shows nothing when no schedule was chosen", async () => {
    render(sheet(null));
    expect(await screen.findByText("Meena")).toBeInTheDocument();
    expect(screen.queryByText(/Patient schedule/)).not.toBeInTheDocument();
  });
});
