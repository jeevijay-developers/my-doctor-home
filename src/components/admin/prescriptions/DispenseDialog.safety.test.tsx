// The safety recheck when a prescription is dispensed: smart prescribing only, and a failing check never stops a sale.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DispenseDialog } from "./DispenseDialog";
import SafetyPanel from "./erx/SafetyPanel";
import { fromMedicineItems } from "./rxShared";
import { createTableMock } from "@/test/tableMock";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { CHECK_TIMEOUT_MS, type SafetyAlert } from "@/lib/rx/safetyApi";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import("@/test/tableMock").createTableMock> }));
const erx = vi.hoisted(() => ({ enabled: true }));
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
  ...(await orig<typeof import("@/lib/pharmacy/sales")>()), fetchSalePreview: () => Promise.reject(new Error("no preview")),
}));
vi.mock("./dispense/DispenseDone", () => ({ default: () => <p>All done</p> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.setConfig({ testTimeout: 20000 });

const med = (name: string): MedicineItem => ({ name, strength: "", morning: 1, afternoon: 0, evening: 1, durationDays: 3, food: "after" });
const meds = [med("Hydroxyzine"), med("Hydralazine")];
const allergy: SafetyAlert = { tier: "block", code: "ALLERGY_DIRECT", line: 0, message: "Patient has a recorded allergy (severe)", source: "s" };
const second: SafetyAlert = { ...allergy, code: "PREGNANCY", line: 1, message: "Not for use in pregnancy" };
const warning: SafetyAlert = { tier: "warn", code: "INTERACTION", line: 1, message: "These two interact", source: "s" };
const serverSays = (...alerts: SafetyAlert[]) => {
  mock.current.rpcs.check_prescription_safety = () => ({ ok: true, checked: { rules: 1, kinds: ["allergy"], version: 1 }, alerts });
};
const checks = () => mock.current.rpc.mock.calls.filter((c) => c[0] === "check_prescription_safety").map((c) => c[1]);
const button = () => screen.getByRole("button", { name: /Dispense and collect/ });
const ticks = () => screen.queryAllByRole("checkbox", { name: /I have checked this alert/ });
const panel = () => screen.getByRole("region", { name: "Safety checks" });

const show = async (medicines = meds) => {
  const ui = (list: MedicineItem[]) => (
    <MemoryRouter><DispenseDialog open onOpenChange={vi.fn()} prescriptionId="rx-1" medicines={list} onDispensed={vi.fn()} /></MemoryRouter>
  );
  const view = render(ui(medicines));
  await screen.findAllByText("20 available");
  return { rerender: (list: MedicineItem[]) => view.rerender(ui(list)) };
};

beforeEach(() => {
  localStorage.clear();
  erx.enabled = true;
  dispense.mockReset().mockResolvedValue("sale-12345678");
  mock.current = createTableMock();
  mock.current.tables.pharmacy_items = { data: ["Hydroxyzine", "Hydralazine"].map((name, i) => (
    { id: `i${i}`, name, brand_name: null, generic_name: null, strength: null, unit_of_measure: "tablet" })), error: null };
  mock.current.tables.pharmacy_sellable_batches = { data: [{ item_id: "i0", stock_qty: 20 }, { item_id: "i1", stock_qty: 20 }], error: null };
  mock.current.tables.prescriptions = { data: { patient_id: "p1", consult_mode: "video" }, error: null };
  serverSays();
});

describe("DispenseDialog safety recheck", () => {
  it("asks for the prescription's own medicines, patient and consultation type", async () => {
    await show();
    await waitFor(() => expect(checks()).toEqual([{ _doctor_id: "clinic-1", _patient_id: "p1", _medicines: meds, _consult_mode: "video" }]));
    const q = mock.current.opsOf("prescriptions")[0];
    expect(mock.current.hasOp(q, "eq", "id", "rx-1")).toBe(true);
  });

  it("shows server, duplicate and look-alike alerts; warnings and notes do not hold up dispensing", async () => {
    serverSays(warning);
    await show([...meds, med("Hydroxyzine")]);
    const warnings = await screen.findByRole("list", { name: "Warning" });
    expect(warnings).toHaveTextContent("These two interact");
    expect(warnings).toHaveTextContent(/more than once/);
    expect(screen.getByRole("list", { name: "Note" })).toHaveTextContent("hydrOXYzine / hydrALAzine");
    expect(ticks()).toHaveLength(0);
    expect(button()).toBeEnabled();
  });

  it("needs every serious alert ticked before it dispenses", async () => {
    serverSays(allergy, second);
    await show();
    await waitFor(() => expect(ticks()).toHaveLength(2));
    expect(within(panel()).getByRole("list", { name: "Serious" })).toHaveTextContent("recorded allergy");
    expect(button()).toBeDisabled();
    fireEvent.click(ticks()[0]);
    expect(button()).toBeDisabled();
    fireEvent.click(ticks()[1]);
    expect(button()).toBeEnabled();
    fireEvent.click(button());
    expect(await screen.findByText("All done")).toBeInTheDocument();
    expect(dispense).toHaveBeenCalledTimes(1);
  });

  it("asks no tick for a medicine that is skipped, and asks again when it is taken back", async () => {
    serverSays(allergy);
    await show();
    await waitFor(() => expect(ticks()).toHaveLength(1));
    const skip = screen.getAllByRole("checkbox", { name: "Skip this medicine" })[0];
    fireEvent.click(skip);
    expect(panel()).toHaveTextContent("recorded allergy");
    expect(ticks()).toHaveLength(0);
    expect(button()).toBeEnabled();
    fireEvent.click(skip);
    expect(button()).toBeDisabled();
  });

  it("asks for the tick again when the prescription changed", async () => {
    serverSays(allergy);
    const { rerender } = await show();
    await waitFor(() => expect(ticks()).toHaveLength(1));
    fireEvent.click(ticks()[0]);
    expect(button()).toBeEnabled();
    rerender([{ ...meds[0], durationDays: 5 }, meds[1]]);
    await waitFor(() => expect(checks()).toHaveLength(2));
    await waitFor(() => expect(ticks()).toHaveLength(1));
    expect(ticks()[0]).not.toBeChecked();
    expect(button()).toBeDisabled();
  });

  it("waits for the answer, but no longer than the time limit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mock.current.rpcs.check_prescription_safety = () => new Promise(() => {});
      await show();
      expect(panel()).toHaveTextContent(/Checking/);
      expect(button()).toBeDisabled();
      await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS + 100); });
      expect(panel()).toHaveTextContent(/Safety check unavailable/);
      expect(button()).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  for (const [what, breakIt] of [
    ["the check fails", () => { mock.current.rpcs.check_prescription_safety = () => ({ data: null, error: { message: "boom" } }); }],
    ["the check is refused", () => { mock.current.rpcs.check_prescription_safety = () => ({ ok: false, error: "FORBIDDEN" }); }],
    ["the check throws", () => { mock.current.rpcs.check_prescription_safety = () => { throw new Error("offline"); }; }],
    ["the prescription cannot be read", () => { mock.current.tables.prescriptions = { data: null, error: { message: "boom" } }; }],
    ["the prescription is hidden", () => { mock.current.tables.prescriptions = { data: null, error: null }; }],
  ] as [string, () => void][]) {
    it(`says so and still dispenses when ${what}`, async () => {
      breakIt();
      await show();
      expect(await screen.findByText(/Safety check unavailable/)).toBeInTheDocument();
      expect(panel()).toHaveTextContent("hydrOXYzine / hydrALAzine");
      fireEvent.click(button());
      expect(await screen.findByText("All done")).toBeInTheDocument();
    });
  }

  it("can be asked again after a failure", async () => {
    mock.current.rpcs.check_prescription_safety = () => ({ ok: false, error: "X" });
    await show();
    await screen.findByText(/Safety check unavailable/);
    serverSays(allergy);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(ticks()).toHaveLength(1));
    expect(screen.queryByText(/Safety check unavailable/)).toBeNull();
  });

  it("checks again when the window is back, and keeps known alerts and ticks if that fails", async () => {
    await show();
    await waitFor(() => expect(button()).toBeEnabled());
    serverSays(allergy);
    fireEvent.focus(window);
    await waitFor(() => expect(ticks()).toHaveLength(1));
    expect(button()).toBeDisabled();
    fireEvent.click(ticks()[0]);
    mock.current.rpcs.check_prescription_safety = () => ({ ok: false, error: "X" });
    fireEvent.focus(window);
    await screen.findByText(/Safety check unavailable/);
    expect(ticks()[0]).toBeChecked();
    expect(button()).toBeEnabled();
  });

  it("says that patient details were not checked without a patient record", async () => {
    mock.current.tables.prescriptions = { data: { patient_id: null, consult_mode: null }, error: null };
    await show();
    await waitFor(() => expect(panel()).toHaveTextContent(/no patient record/i));
    expect(checks()[0]).toMatchObject({ _patient_id: null, _consult_mode: null });
  });

  it("asks and shows nothing with smart prescribing off", async () => {
    erx.enabled = false;
    serverSays(allergy);
    await show();
    fireEvent.focus(window);
    expect(button()).toBeEnabled();
    expect(screen.queryByRole("region", { name: "Safety checks" })).toBeNull();
    expect(checks()).toHaveLength(0);
    expect(mock.current.opsOf("prescriptions")).toHaveLength(0);
  });
});

describe("SafetyPanel in the prescription form", () => {
  it("notes look-alike names without asking for a reason", async () => {
    const onState = vi.fn();
    render(<SafetyPanel patientId="p1" medicines={fromMedicineItems(meds)} onState={onState} />);
    expect(await screen.findByRole("list", { name: "Note" })).toHaveTextContent("hydrOXYzine / hydrALAzine");
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ settled: true, missing: 0 })), { timeout: 4000 });
  });
});
