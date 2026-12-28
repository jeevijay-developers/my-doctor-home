import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PrescriptionPatientFields, { type PatientFieldsValue } from "./PrescriptionPatientFields";

vi.mock("./PatientCombobox", () => ({ default: (p: { id: string }) => <button role="combobox" aria-label="Patient" id={p.id} /> }));

const v = (o: Partial<PatientFieldsValue> = {}): PatientFieldsValue => ({ patient_id: "", patient_name: "", date: "2026-11-18", patient_age: "", patient_weight: "", ...o });
const show = (value: PatientFieldsValue, layout?: "stack" | "grid") =>
  render(<PrescriptionPatientFields idPrefix="t" selectLabel="Patient" clinicId="c" value={value} onChange={vi.fn()} layout={layout} />);

describe("PrescriptionPatientFields layout", () => {
  it("default has no grid wrapper", () => {
    show(v());
    expect(screen.queryByTestId("patient-fields-grid")).toBeNull();
  });

  it("grid: four-column grid, name spans two when unlinked", () => {
    show(v(), "grid");
    const grid = screen.getByTestId("patient-fields-grid");
    expect(grid.className).toContain("grid-cols-2");
    expect(grid.className).toContain("sm:grid-cols-4");
    expect(screen.getByLabelText(/patient name/i).parentElement!.className).toContain("col-span-2");
    expect(grid).toContainElement(screen.getByLabelText("Age"));
    expect(grid).toContainElement(screen.getByLabelText(/weight/i));
    expect(grid).not.toContainElement(screen.getByRole("combobox"));
  });

  it("grid: linked patient drops the name but keeps the same grid", () => {
    show(v({ patient_id: "p1", patient_name: "A" }), "grid");
    expect(screen.queryByLabelText(/patient name/i)).toBeNull();
    expect(screen.getByTestId("patient-fields-grid")).toBeInTheDocument();
  });
});
