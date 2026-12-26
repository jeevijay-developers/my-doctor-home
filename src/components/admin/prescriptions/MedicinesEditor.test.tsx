import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MedicinesEditor } from "./MedicinesEditor";
import { emptyMedicineFormItem, type MedicineFormItem } from "./rxShared";

const erx = vi.hoisted(() => ({ enabled: false}));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1" } }) }));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const row = (): MedicineFormItem => ({ ...emptyMedicineFormItem(), name: "Paracetamol", strength: "500 mg", durationDays: "5" });

describe("MedicinesEditor advanced dose", () => {
  beforeEach(() => { erx.enabled = false; });

  it("has no Advanced dose control with erx off", () => {
    render(<MedicinesEditor items={[row()]} onChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /advanced dose/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Dose BD" })).toBeInTheDocument();
  });

  it("shows it with erx on and an every-8-hours edit reaches onChange", () => {
    erx.enabled = true;
    const onChange = vi.fn();
    const Stateful = () => {
      const [items, setItems] = useState([row()]);
      return <MedicinesEditor items={items} onChange={(n) => { onChange(n); setItems(n); }} />;
    };
    render(<Stateful />);
    fireEvent.click(screen.getByRole("button", { name: /advanced dose/i }));
    fireEvent.click(screen.getByRole("button", { name: "Every N hours" }));
    onChange.mockClear();
    fireEvent.change(screen.getByLabelText(/every how many hours/i), { target: { value: "8" } });
    const next = onChange.mock.calls.at(-1)![0] as MedicineFormItem[];
    expect(next[0].every_hours).toBe("8");
    expect(next[0].name).toBe("Paracetamol");
  });

  it("a time preset after Every 8 hours replaces it", () => {
    erx.enabled = true;
    const onChange = vi.fn();
    render(<MedicinesEditor items={[{ ...row(), every_hours: "8" }]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Dose BD" }));
    const next = onChange.mock.calls.at(-1)![0] as MedicineFormItem[];
    expect(next[0]).toMatchObject({ every_hours: "", sos: false, stat: false, taper: [], morning: true, evening: true });
  });

  it("refuses to save Every N hours with no number", () => {
    erx.enabled = true;
    const onChange = vi.fn();
    render(<MedicinesEditor items={[{ ...row(), every_hours: "0" }]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Save Medicine" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a saved every-8-hours line shows its real dose", () => {
    erx.enabled = true;
    render(<MedicinesEditor items={[{ ...row(), every_hours: "8", saved: true }]} onChange={vi.fn()} />);
    expect(screen.getByText(/Every 8 hours/)).toBeInTheDocument();
    expect(screen.queryByText(/Morning-Afternoon-Evening: 0-0-0/)).toBeNull();
  });
});
