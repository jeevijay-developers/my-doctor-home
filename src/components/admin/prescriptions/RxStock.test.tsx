import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { useState } from "react";

const lib = vi.hoisted(() => ({ search: vi.fn(), subs: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("@/lib/pharmacy/rxStock", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/rxStock")>();
  return { ...actual, searchPharmacyForPrescribing: lib.search, getPharmacySubstitutes: lib.subs };
});

import { MedicineNameCombobox } from "./MedicineNameCombobox";
import { RxStockLine } from "./RxStock";

const item = (o: Partial<Record<string, unknown>> = {}) => ({
  itemId: "i1", name: "Crocin", strength: "650 mg", form: "tablet", genericName: "Paracetamol", scheduleClass: null,
  sellableQty: 42, nearestExpiry: "2027-03-01", expiring90Qty: 0, mrp: 31.5, ...o,
});

function Harness({ enabled = true }: { enabled?: boolean }) {
  const [v, setV] = useState("");
  return <MedicineNameCombobox value={v} onChange={setV} doctorId="d1" enabled={enabled} placeholder="name" />;
}

beforeEach(() => { lib.search.mockReset(); lib.subs.mockReset(); });

describe("MedicineNameCombobox", () => {
  it("is a plain input with zero network calls when pharmacy is not available", async () => {
    render(<Harness enabled={false} />);
    const input = screen.getByPlaceholderText("name");
    expect(input).not.toHaveAttribute("role", "combobox");
    fireEvent.change(input, { target: { value: "croc" } });
    await new Promise((r) => setTimeout(r, 350));
    expect(lib.search).not.toHaveBeenCalled();
    expect(input).toHaveValue("croc");
  });

  it("suggests with stock chips and is keyboard navigable; free text stays possible", async () => {
    lib.search.mockResolvedValue([item(), item({ itemId: "i2", name: "Calpol", strength: "500 mg", sellableQty: 0 })]);
    render(<Harness />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "cro" } });
    const list = await screen.findByRole("listbox");
    expect(lib.search).toHaveBeenCalledWith("d1", "cro");
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getByText("In stock: 42")).toBeInTheDocument();
    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(list).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("Crocin 650 mg");
    expect(screen.queryByRole("listbox")).toBeNull();
    // picking does not trigger a second search for the filled text
    await new Promise((r) => setTimeout(r, 350));
    expect(lib.search).toHaveBeenCalledTimes(1);

    // free text still works
    fireEvent.change(input, { target: { value: "My own syrup" } });
    expect(input).toHaveValue("My own syrup");
  });

  it("Enter without a highlighted option keeps the typed text; Escape closes the list", async () => {
    lib.search.mockResolvedValue([item()]);
    render(<Harness />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "cro" } });
    await screen.findByRole("listbox");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("cro");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(input).toHaveValue("cro");
  });

  it("does not search for a single character", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c" } });
    await new Promise((r) => setTimeout(r, 350));
    expect(lib.search).not.toHaveBeenCalled();
  });

  it("click picks an option by mouse", async () => {
    lib.search.mockResolvedValue([item()]);
    render(<Harness />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cro" } });
    fireEvent.click(await screen.findByRole("option"));
    expect(screen.getByRole("combobox")).toHaveValue("Crocin 650 mg");
  });
});

describe("RxStockLine", () => {
  const entry = (qty: number | null, kind = "exact") => ({ inputName: "crocin", itemId: kind === "exact" || kind === "prefix" ? "i1" : null, name: "Crocin", sellableQty: qty, matchKind: kind as "exact" });
  const setup = (e: ReturnType<typeof entry> | undefined, onUse = vi.fn()) => {
    render(<RxStockLine entry={e} medicineLabel="Crocin" loadSubstitutes={lib.subs} onUseSubstitute={onUse} />);
    return onUse;
  };

  it("renders In stock without a Substitutes button", () => {
    setup(entry(42));
    expect(screen.getByText("In stock: 42")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /substitutes/i })).toBeNull();
  });

  it("renders nothing for ambiguous, none or unknown", () => {
    for (const e of [entry(null, "ambiguous"), entry(null, "none"), undefined]) {
      const { container, unmount } = render(<RxStockLine entry={e} medicineLabel="x" loadSubstitutes={lib.subs} onUseSubstitute={vi.fn()} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("out of stock: lists substitutes and swaps only after explicit confirm", async () => {
    lib.subs.mockResolvedValue([item({ itemId: "s1", name: "Calpol", strength: "650 mg", sellableQty: 12, mrp: 28 })]);
    const onUse = setup(entry(0));
    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Substitutes for Crocin" }));
    expect(await screen.findByText("Calpol 650 mg tablet")).toBeInTheDocument();
    expect(lib.subs).toHaveBeenCalledWith("i1");
    expect(screen.getByText("In stock: 12")).toBeInTheDocument();
    expect(screen.getByText(/MRP/)).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use this instead" }));
    expect(screen.getByText("Same generic, strength and form. You are choosing the substitute.")).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Confirm: use Calpol/ }));
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ itemId: "s1" }));
  });

  it("low stock also offers substitutes; empty list says so", async () => {
    lib.subs.mockResolvedValue([]);
    setup(entry(6));
    expect(screen.getByText("Low: 6 left")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /substitutes for/i }));
    expect(await screen.findByText(/No in-stock substitute/)).toBeInTheDocument();
  });
});
