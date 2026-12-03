import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DispenseDialog } from "./DispenseDialog";

const dispenseMock = vi.fn();
const tables: Record<string, { data: unknown[]; error: null }> = {};
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "order", "limit"]) chain[m] = () => chain;
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve(tables[t]).then(res);
      return chain;
    },
  },
}));
vi.mock("@/lib/pharmacy/dispensing", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/dispensing")>();
  return { ...actual, dispensePrescription: (...a: unknown[]) => dispenseMock(...a) };
});
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "clinic-1" } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const meds = [
  { name: "Tab Crocin 650", strength: "", morning: 1 as const, afternoon: 0 as const, evening: 1 as const, durationDays: 3, food: "after" as const },
];

function setup(opts: { stock?: number; sales?: unknown[] } = {}) {
  tables.pharmacy_items = { error: null, data: [{ id: "i1", name: "Crocin", brand_name: null, generic_name: "Paracetamol", strength: "650mg", unit_of_measure: "tablet" }] };
  tables.pharmacy_sellable_batches = { error: null, data: [{ item_id: "i1", stock_qty: opts.stock ?? 20 }] };
  tables.pharmacy_sales = { error: null, data: opts.sales ?? [] };
  const onDispensed = vi.fn();
  render(<DispenseDialog open onOpenChange={vi.fn()} prescriptionId="rx-1" medicines={meds} onDispensed={onDispensed} />);
  return onDispensed;
}

describe("DispenseDialog", () => {
  beforeEach(() => { dispenseMock.mockReset(); localStorage.clear(); });

  it("auto-matches, shows stock, and dispenses the default quantity", async () => {
    dispenseMock.mockResolvedValueOnce("sale-12345678");
    const onDispensed = setup();
    expect(await screen.findByText("20 available")).toBeInTheDocument();
    expect(screen.getByLabelText(/quantity for/i)).toHaveValue(6);
    fireEvent.click(screen.getByRole("button", { name: "Dispense" }));
    await waitFor(() => expect(onDispensed).toHaveBeenCalledWith("sale-12345678"));
    expect(dispenseMock).toHaveBeenCalledWith("rx-1", [{ itemId: "i1", qty: 6 }]);
    expect(localStorage.getItem("pharmacy.dispenseMatch.clinic-1")).toContain("i1");
  });

  it("blocks over-selling and out-of-stock", async () => {
    setup({ stock: 4 });
    expect(await screen.findByText("Only 4 available")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dispense" })).toBeDisabled();
  });

  it("requires confirmation when already dispensed", async () => {
    setup({ sales: [{ id: "s1", created_at: "2026-12-01T10:00:00Z" }] });
    expect(await screen.findByText(/already dispensed on/i)).toBeInTheDocument();
    const btn = screen.getByRole("button", { name: "Dispense" });
    expect(btn).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/dispense this prescription again/i));
    expect(btn).not.toBeDisabled();
  });

  it("shows a mapped error from the database", async () => {
    dispenseMock.mockRejectedValueOnce(new Error("INSUFFICIENT_STOCK"));
    setup();
    await screen.findByText("20 available");
    fireEvent.click(screen.getByRole("button", { name: "Dispense" }));
    expect(await screen.findByText(/not enough stock/i)).toBeInTheDocument();
  });
});
