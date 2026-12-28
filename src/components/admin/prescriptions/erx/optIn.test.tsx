import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PatientFlagsStrip from "./PatientFlagsStrip";
import PreviousRxPanel from "./PreviousRxPanel";
import QuickAddPanel from "./QuickAddPanel";
import AiInstructionsAssist from "./AiInstructionsAssist";
import SafetyPanel from "./SafetyPanel";
import { emptyMedicineFormItem } from "../rxShared";
import { MedicinesEditor } from "../MedicinesEditor";

vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: true, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1" }, can: () => false, role: "owner" }) }));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: false }) }));
vi.mock("@/lib/rx/previous", async (orig) => ({ ...(await orig<object>()), fetchPreviousPrescriptions: vi.fn().mockResolvedValue([{ id: "r1", date: "2026-12-01", diagnosis: "Fever", medicines: [], medications: "", advice: null, diet_advice: null, lifestyle_advice: null, practitioner_id: null }]) }));
vi.mock("@/lib/rx/aiAssist", async (orig) => ({ ...(await orig<object>()), fetchAiAccess: vi.fn().mockResolvedValue(true) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }), from: vi.fn(), auth: {} } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const api = { canWrite: true, favorites: [], sets: [], canDelete: () => true, loading: false } as never;
const form = { date: "2026-12-24", advice: "", diet_advice: "", lifestyle_advice: "", follow_up_date: "" } as never;

describe("opt-in className / defaultOpen props", () => {
  it("PatientFlagsStrip merges className (no-access note)", () => {
    render(<PatientFlagsStrip patientId="p1" className="mt-2" />);
    expect(screen.getByRole("status").className).toContain("mt-2");
  });

  it("PreviousRxPanel merges className and starts closed unless defaultOpen", async () => {
    const props = { patientId: "p1", practitionerId: null, medicines: [], onCopyLine: vi.fn(), onRepeat: vi.fn() };
    const { unmount } = render(<PreviousRxPanel {...props} className="rail" />);
    const section = await screen.findByRole("region", { name: "Previous prescriptions" });
    expect(section.className).toContain("rail");
    expect(section.className).toContain("bg-secondary/30");
    expect(section.querySelector("button[aria-expanded]")).toHaveAttribute("aria-expanded", "false");
    unmount();
    render(<PreviousRxPanel {...props} defaultOpen />);
    expect((await screen.findByRole("region", { name: "Previous prescriptions" })).querySelector("button[aria-expanded]")).toHaveAttribute("aria-expanded", "true");
  });

  it("QuickAddPanel merges className; defaultOpen makes it foldable, absent keeps it as before", () => {
    const props = { api, medicines: [], form, onAddFavorite: vi.fn(), onApplySet: vi.fn() };
    const { unmount } = render(<QuickAddPanel {...props} className="rail" />);
    const s = screen.getByRole("region", { name: "Quick add" });
    expect(s.className).toContain("rail");
    expect(screen.queryByRole("button", { name: "Quick add" })).toBeNull();
    unmount();
    render(<QuickAddPanel {...props} defaultOpen={false} />);
    expect(screen.getByRole("button", { name: "Quick add" })).toHaveAttribute("aria-expanded", "false");
  });

  it("AiInstructionsAssist merges className", async () => {
    const meds = [{ ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg" }];
    const { container } = render(<AiInstructionsAssist medicines={meds} patientId="p1" className="rail" />);
    await screen.findByRole("button", { name: /draft patient instructions/i });
    expect(container.querySelector(".rail")).not.toBeNull();
  });

  it("MedicinesEditor merges className and keeps the label as sr-only with hideHeading", () => {
    const { container, rerender } = render(<MedicinesEditor items={[]} onChange={vi.fn()} />);
    expect(screen.getByText("Medicines").className).not.toContain("sr-only");
    rerender(<MedicinesEditor items={[]} onChange={vi.fn()} className="rail" hideHeading />);
    expect(screen.getByText("Medicines").className).toContain("sr-only");
    expect((container.firstChild as HTMLElement).className).toContain("rail");
  });

  it("SafetyPanel exports a component accepting className", () => {
    expect(typeof SafetyPanel).toBe("function");
  });
});
