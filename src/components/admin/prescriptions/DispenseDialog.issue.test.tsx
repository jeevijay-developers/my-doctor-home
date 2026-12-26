// Dispensing marks the prescription issued: once, after the sale is recorded, with smart prescribing only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DispenseDialog } from "./DispenseDialog";
import { clearErxEnabledCache } from "@/lib/rx/issue";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import("@/test/tableMock").createTableMock> }));
const erx = vi.hoisted(() => ({ enabled: false }));
const never = () => new Promise(() => {});
const dispense = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "clinic-1" }, can: () => true }) }));
vi.mock("@/lib/pharmacy/dispensing", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/dispensing")>()), dispensePrescription: dispense,
}));
vi.mock("@/lib/pharmacy/rxDispense", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/rxDispense")>()),
  fetchRxStatus: () => Promise.resolve({ state: "none", issued_on: "2026-12-24", today: "2026-12-24", legacy: false, medicines: [], sales: [] }),
}));
vi.mock("@/lib/pharmacy/sales", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/sales")>()),
  fetchSalePreview: () => Promise.reject(new Error("no preview")),
}));
vi.mock("./dispense/DispenseDone", () => ({ default: () => <p>All done</p> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const issued = () => mock.current.rpc.mock.calls.filter((c) => c[0] === "issue_prescription");
const meds = [{ name: "Crocin", strength: "", morning: 1 as const, afternoon: 0 as const, evening: 1 as const, durationDays: 3, food: "after" as const }];

async function dispenseOnce() {
  const onDispensed = vi.fn();
  render(
    <MemoryRouter>
      <DispenseDialog open onOpenChange={vi.fn()} prescriptionId="rx-1" medicines={meds} onDispensed={onDispensed} />
    </MemoryRouter>,
  );
  await screen.findByText("20 available");
  fireEvent.click(screen.getByRole("button", { name: /Dispense and collect/ }));
  return onDispensed;
}

describe("DispenseDialog issues the prescription", () => {
  beforeEach(() => {
    localStorage.clear();
    clearErxEnabledCache();
    dispense.mockReset().mockResolvedValue("sale-12345678");
    erx.enabled = true;
    mock.current = createTableMock();
    mock.current.tables.pharmacy_items = { data: [{ id: "i1", name: "Crocin", brand_name: null, generic_name: null, strength: null, unit_of_measure: "tablet" }], error: null };
    mock.current.tables.pharmacy_sellable_batches = { data: [{ item_id: "i1", stock_qty: 20 }], error: null };
    mock.current.rpcs.clinic_erx_enabled = () => ({ data: true, error: null });
    mock.current.rpcs.issue_prescription = () => ({ data: { issued: true }, error: null });
  });

  it("once after a successful dispense with smart prescribing on", async () => {
    const onDispensed = await dispenseOnce();
    expect(await screen.findByText("All done")).toBeInTheDocument();
    expect(onDispensed).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(issued()).toEqual([["issue_prescription", { _id: "rx-1" }]]));
  });

  it("also when the screen's own access check said off but the clinic has it on", async () => {
    erx.enabled = false;
    await dispenseOnce();
    await waitFor(() => expect(issued()).toHaveLength(1));
  });

  it("never with smart prescribing off", async () => {
    erx.enabled = false;
    mock.current.rpcs.clinic_erx_enabled = () => ({ data: false, error: null });
    await dispenseOnce();
    expect(await screen.findByText("All done")).toBeInTheDocument();
    await waitFor(() => expect(mock.current.rpc).toHaveBeenCalledWith("clinic_erx_enabled", { _doctor_id: "clinic-1" }));
    await new Promise((r) => setTimeout(r, 30));
    expect(issued()).toHaveLength(0);
  });

  it("not when dispensing failed", async () => {
    dispense.mockRejectedValue(new Error("INSUFFICIENT_STOCK"));
    await dispenseOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent(/not enough stock/i);
    expect(issued()).toHaveLength(0);
  });

  for (const [what, breakIt] of [
    ["issuing is refused", () => { mock.current.rpcs.issue_prescription = () => ({ data: null, error: { message: "FORBIDDEN" } }); }],
    ["issuing never answers", () => { mock.current.rpcs.issue_prescription = never; }],
    ["the access check never answers", () => { mock.current.rpcs.clinic_erx_enabled = never; }],
  ] as [string, () => void][]) {
    it(`the sale completes at once when ${what}`, async () => {
      breakIt();
      const onDispensed = await dispenseOnce();
      expect(await screen.findByText("All done", {}, { timeout: 900 })).toBeInTheDocument();
      expect(onDispensed).toHaveBeenCalledWith("sale-12345678");
      expect(screen.queryByRole("alert")).toBeNull();
    });
  }
});
