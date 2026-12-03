import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const search = vi.fn();
vi.mock("@/lib/pharmacy/salePatient", () => ({ searchClinicPatients: (...a: unknown[]) => search(...a) }));
vi.mock("@/hooks/useDebouncedValue", () => ({ useDebouncedValue: <T,>(v: T) => v }));

import SalePatientPicker from "./SalePatientPicker";

beforeEach(() => search.mockReset());

describe("SalePatientPicker", () => {
  it("searches the clinic's patients and returns the picked one", async () => {
    search.mockResolvedValue([
      { patientId: "p1", name: "Asha Rao", phone: "9800000000", age: 34 },
      { patientId: "p2", name: "Ashok Nair", phone: null, age: null },
    ]);
    const onChange = vi.fn();
    render(<SalePatientPicker clinicId="c1" value={null} onChange={onChange} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ash" } });
    await waitFor(() => expect(search).toHaveBeenCalledWith("c1", "ash"));
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(2);
    fireEvent.click(options[0]);
    expect(onChange).toHaveBeenCalledWith({ patientId: "p1", name: "Asha Rao" });
  });

  it("supports keyboard selection", async () => {
    search.mockResolvedValue([{ patientId: "p1", name: "Asha Rao", phone: null, age: null }]);
    const onChange = vi.fn();
    render(<SalePatientPicker clinicId="c1" value={null} onChange={onChange} />);
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "asha" } });
    await screen.findByRole("option");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith({ patientId: "p1", name: "Asha Rao" });
  });

  it("says so when nothing matches and shows a supplied error", async () => {
    search.mockResolvedValue([]);
    render(<SalePatientPicker clinicId="c1" value={null} onChange={vi.fn()} error="Choose the patient" />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(await screen.findByText(/no matching patient/i)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the patient");
  });

  it("shows the chosen patient with a way to change it", () => {
    const onChange = vi.fn();
    render(<SalePatientPicker clinicId="c1" value={{ patientId: "p1", name: "Asha Rao" }} onChange={onChange} />);
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /change patient/i }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("does not search for a single character", () => {
    render(<SalePatientPicker clinicId="c1" value={null} onChange={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "a" } });
    expect(search).not.toHaveBeenCalled();
  });
});
