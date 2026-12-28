import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { DoseEditor } from "./DoseEditor";
import { emptyMedicineFormItem, type MedicineFormItem } from "../rxShared";

const base = (over: Partial<MedicineFormItem> = {}): MedicineFormItem => ({
  ...emptyMedicineFormItem(), name: "Paracetamol", strength: "500 mg", durationDays: "5", ...over,
});

const open = () => fireEvent.click(screen.getByRole("button", { name: /advanced dose/i }));

const Harness = ({ start, spy }: { start: MedicineFormItem; spy?: (p: Partial<MedicineFormItem>) => void }) => {
  const [item, setItem] = useState(start);
  return <DoseEditor item={item} onChange={(p) => { spy?.(p); setItem({ ...item, ...p }); }} />;
};

describe("DoseEditor", () => {
  it("is collapsed until opened", () => {
    render(<Harness start={base()} />);
    expect(screen.queryByRole("group", { name: /dose kind/i })).toBeNull();
    open();
    expect(screen.getByRole("group", { name: /dose kind/i })).toBeInTheDocument();
  });

  it("every N hours emits every_hours and clears the other kinds", () => {
    const spy = vi.fn();
    render(<Harness start={base({ morning: true, sos: true, max_per_day: "3" })} spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Every N hours" }));
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ every_hours: "0", sos: false, max_per_day: "", stat: false, morning: false, taper: [] }));
    fireEvent.change(screen.getByLabelText(/every how many hours/i), { target: { value: "8" } });
    expect(spy).toHaveBeenLastCalledWith({ every_hours: "8" });
    expect(screen.getByText(/Every 8 hours/)).toBeInTheDocument();
  });

  it("SOS emits sos and max_per_day, and clears every_hours", () => {
    const spy = vi.fn();
    render(<Harness start={base({ every_hours: "6" })} spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "When needed (SOS)" }));
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ sos: true, every_hours: "", stat: false }));
    fireEvent.change(screen.getByLabelText(/maximum doses/i), { target: { value: "3" } });
    expect(spy).toHaveBeenLastCalledWith({ max_per_day: "3" });
    expect(screen.getByText(/max 3 doses a day/)).toBeInTheDocument();
  });

  it("stat clears sos and schedule fields", () => {
    const spy = vi.fn();
    render(<Harness start={base({ sos: true, max_per_day: "2", evening: true })} spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "One time (stat)" }));
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ stat: true, sos: false, max_per_day: "", evening: false, every_hours: "" }));
    expect(screen.getByText(/One time, now/)).toBeInTheDocument();
  });

  it("switching back to Schedule clears every_hours, sos and stat", () => {
    const spy = vi.fn();
    render(<Harness start={base({ stat: true })} spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    expect(spy).toHaveBeenLastCalledWith({ every_hours: "", sos: false, max_per_day: "", stat: false });
  });

  it("emits amount, unit, route and instruction", () => {
    const spy = vi.fn();
    render(<Harness start={base({ morning: true })} spy={spy} />);
    open();
    fireEvent.change(screen.getByLabelText("Amount per dose"), { target: { value: "2" } });
    expect(spy).toHaveBeenLastCalledWith({ dose_amount: "2" });
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "tablet" } });
    expect(spy).toHaveBeenLastCalledWith({ unit: "tablet" });
    fireEvent.change(screen.getByLabelText("Route"), { target: { value: "oral" } });
    expect(spy).toHaveBeenLastCalledWith({ route: "oral" });
    fireEvent.change(screen.getByLabelText("Instruction"), { target: { value: "With water" } });
    expect(spy).toHaveBeenLastCalledWith({ instruction: "With water" });
    expect(screen.getByText(/2 tablets/)).toBeInTheDocument();
    expect(screen.getByText(/10 in total/)).toBeInTheDocument();
  });

  it("taper steps can be added up to 6 and removed", () => {
    render(<Harness start={base()} />);
    open();
    const add = screen.getByRole("button", { name: /add step/i });
    for (let i = 0; i < 8; i++) fireEvent.click(add);
    expect(screen.getAllByRole("group", { name: /^Step \d$/ })).toHaveLength(6);
    expect(add).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove step 6" }));
    expect(screen.getAllByRole("group", { name: /^Step \d$/ })).toHaveLength(5);
    expect(add).not.toBeDisabled();
  });

  it("a taper step takes days and times and shows in the preview", () => {
    render(<Harness start={base()} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /add step/i }));
    fireEvent.change(screen.getByLabelText("Step 1 days"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Step 1 morning" }));
    expect(screen.getByText(/for 3 days/)).toBeInTheDocument();
    expect(screen.getByText(/3 in total/)).toBeInTheDocument();
  });

  it("hides tapering for non-schedule kinds", () => {
    render(<Harness start={base({ stat: true })} />);
    open();
    expect(screen.queryByRole("button", { name: /add step/i })).toBeNull();
  });

  it("choosing Every N hours leaves the number invalid until typed, and clearing it again keeps it invalid", () => {
    const spy = vi.fn();
    render(<Harness start={base()} spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Every N hours" }));
    expect(screen.getByText(/Enter every how many hours/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/every how many hours/i), { target: { value: "8" } });
    expect(screen.queryByText(/Enter every how many hours/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/every how many hours/i), { target: { value: "" } });
    expect(spy).toHaveBeenLastCalledWith({ every_hours: "0" });
    expect(screen.getByLabelText(/every how many hours/i)).toHaveValue("");
    expect(screen.getByText(/Enter every how many hours/)).toBeInTheDocument();
  });

  it("clicking the chosen kind again keeps what was typed", () => {
    const spy = vi.fn();
    render(<Harness start={base({ every_hours: "8" })} spy={spy} />);
    open();
    spy.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Every N hours" }));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/every how many hours/i)).toHaveValue("8");
  });

  it("does not preview a fallback while a taper step is incomplete", () => {
    render(<Harness start={base({ morning: true, evening: true })} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /add step/i }));
    expect(screen.getByText("Not complete yet")).toBeInTheDocument();
    expect(screen.getByText("Not known yet")).toBeInTheDocument();
    expect(screen.getByText(/Enter valid days, times and dose/)).toBeInTheDocument();
  });

  it("two open editors keep their fields apart", () => {
    render(<><DoseEditor item={base()} onChange={vi.fn()} /><DoseEditor item={base()} onChange={vi.fn()} /></>);
    screen.getAllByRole("button", { name: /advanced dose/i }).forEach((b) => fireEvent.click(b));
    const labels = screen.getAllByText("Amount per dose");
    const inputs = screen.getAllByPlaceholderText("e.g. 1");
    expect(labels).toHaveLength(2);
    const ids = inputs.map((i) => i.id);
    expect(new Set(ids).size).toBe(2);
    labels.forEach((l, i) => expect((l as HTMLLabelElement).htmlFor).toBe(ids[i]));
  });
});
