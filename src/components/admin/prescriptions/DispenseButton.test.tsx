import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DispenseButton } from "./DispenseButton";

vi.mock("./DispenseDialog", () => ({
  DispenseDialog: (p: { open: boolean; prescriptionId: string; onDispensed: (id: string) => void }) =>
    p.open ? <button onClick={() => p.onDispensed("sale-1")}>dialog-{p.prescriptionId}</button> : null,
}));

const access = { visible: true };
const perms = { dispense: true };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ can: () => perms.dispense }) }));

const meds = [{ name: "Crocin", strength: "", morning: 1 as const, afternoon: 0 as const, evening: 1 as const, durationDays: 3, food: "after" as const }];

describe("DispenseButton", () => {
  beforeEach(() => { access.visible = true; perms.dispense = true; });

  it("opens the dialog and forwards the sale id", () => {
    const onDispensed = vi.fn();
    render(<DispenseButton prescriptionId="rx-1" medicines={meds} onDispensed={onDispensed} />);
    fireEvent.click(screen.getByRole("button", { name: /dispense/i }));
    fireEvent.click(screen.getByText("dialog-rx-1"));
    expect(onDispensed).toHaveBeenCalledWith("sale-1");
  });

  it("renders nothing without medicines", () => {
    const { container } = render(<DispenseButton prescriptionId="rx-1" medicines={[]} onDispensed={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing without the pharmacy feature or the dispense permission", () => {
    access.visible = false;
    const { container, rerender } = render(<DispenseButton prescriptionId="rx-1" medicines={meds} onDispensed={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    access.visible = true;
    perms.dispense = false;
    rerender(<DispenseButton prescriptionId="rx-1" medicines={meds} onDispensed={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
