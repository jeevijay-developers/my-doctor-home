import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TimePicker from "./TimePicker";

const SLOTS = ["09:00", "09:30", "10:00", "13:00", "17:00", "18:30"];

const Harness = ({ slots = SLOTS, unavailable = ["10:30"], start = "09:00", onChange }: { slots?: string[]; unavailable?: string[]; start?: string; onChange?: (t: string) => void }) => {
  const [value, setValue] = useState(start);
  return (
    <TimePicker
      slots={slots}
      unavailable={unavailable}
      value={value}
      onChange={(t) => {
        setValue(t);
        onChange?.(t);
      }}
    />
  );
};

const group = () => screen.getByRole("radiogroup", { name: "Time slot" });

describe("TimePicker", () => {
  it("shows every time as a chip, grouped into morning, afternoon and evening", () => {
    render(<Harness />);
    expect(screen.getByText("Morning")).toBeInTheDocument();
    expect(screen.getByText("Afternoon")).toBeInTheDocument();
    expect(screen.getByText("Evening")).toBeInTheDocument();
    expect(within(group()).getAllByRole("radio").map((r) => r.textContent)).toEqual(["09:00 AM", "09:30 AM", "10:00 AM", "10:30 AM", "01:00 PM", "05:00 PM", "06:30 PM"]);
  });

  it("marks the chosen time as checked", () => {
    render(<Harness />);
    expect(screen.getByRole("radio", { name: "09:00 AM" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "09:30 AM" })).toHaveAttribute("aria-checked", "false");
  });

  it("keeps a booked time in the list, disabled and announced as booked", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const booked = screen.getByRole("radio", { name: "10:30 AM, booked" });
    expect(booked).toBeDisabled();
    fireEvent.click(booked);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/already booked/)).toBeInTheDocument();
  });

  it("selects a free time on click", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "05:00 PM" }));
    expect(onChange).toHaveBeenLastCalledWith("17:00");
    expect(screen.getByRole("radio", { name: "05:00 PM" })).toHaveAttribute("aria-checked", "true");
  });

  it("moves between free times with the arrow keys, skipping booked ones", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const ten = screen.getByRole("radio", { name: "10:00 AM" });
    ten.focus();
    fireEvent.keyDown(group(), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("13:00");
  });

  it("is one Tab stop: only the chosen chip is tabbable", () => {
    render(<Harness />);
    const tabbable = within(group()).getAllByRole("radio").filter((r) => r.getAttribute("tabindex") === "0");
    expect(tabbable.map((r) => r.textContent)).toEqual(["09:00 AM"]);
  });

  it("with nothing to show, says why instead of an empty control", () => {
    render(<TimePicker slots={[]} value="" onChange={() => {}} emptyLabel="Pick a date first to see the times" />);
    expect(screen.getByText("Pick a date first to see the times")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("only ever reports a slot from the free list", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    for (const radio of within(group()).getAllByRole("radio")) fireEvent.click(radio);
    for (const call of onChange.mock.calls) expect(SLOTS).toContain(call[0]);
  });
});
