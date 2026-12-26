/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrescriptionsPage from "./PrescriptionsPage";
import { createTableMock } from "@/test/tableMock";
import { clearRxStockCache } from "@/lib/pharmacy/rxStock";

const mock = vi.hoisted(() => ({ current: null as any }));
const pharm = vi.hoisted(() => ({ visible: true }));

vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return { useProfile: () => ({ profile, can: () => true, isStaff: false, role: "owner", myPractitionerId: null }) };
});
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: false, loading: false }) }));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: pharm.visible, loading: false }) }));
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined }),
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const PATIENTS = [{ id: "p1", name: "Aaryan", phone: "8871876376", gender: "male", age: 34, weight: 62.5 }];
const savedRows = () =>
  mock.current.opsOf("prescriptions").flatMap((q: any) => q.ops.filter((o: any[]) => o[0] === "insert").map((o: any[]) => o[1]));
const rpcCalls = (fn: string) => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === fn);

beforeEach(() => {
  vi.clearAllMocks();
  clearRxStockCache();
  pharm.visible = true;
  mock.current = createTableMock();
  mock.current.tables.patients = { data: PATIENTS, error: null };
  mock.current.tables.prescriptions = (ops: any[]) =>
    ops.some((o) => o[0] === "insert")
      ? { data: { id: "rx1", patient_id: "p1", patient_name: "Aaryan", date: "2026-11-18", medicines: [] }, error: null }
      : { data: [], count: 0, error: null };
  mock.current.rpcs.get_pharmacy_stock_for_names = (a: any) =>
    a._names.map((n: string) => ({ input_name: n, item_id: "i1", name: "Crocin", sellable_qty: 0, match_kind: "exact" }));
  mock.current.rpcs.get_pharmacy_substitutes = () => [
    { item_id: "s1", name: "Calpol", strength: "650 mg", form: "tablet", generic_name: "Paracetamol", sellable_qty: 30, nearest_expiry: "2027-06-01", expiring_90_qty: 0, mrp: 25, schedule_class: null },
  ];
  mock.current.rpcs.search_pharmacy_for_prescribing = () => [];
});

const openWithMedicine = async () => {
  render(<MemoryRouter><PrescriptionsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /new prescription/i }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(await within(dialog).findByRole("combobox", { name: /patient/i }));
  fireEvent.click(await screen.findByRole("option", { name: "Aaryan (8871876376)" }));
  return dialog;
};

describe("PrescriptionsPage - pharmacy stock aid", () => {
  it("shows the chip, offers substitutes, and a substitute changes only the name; the saved row has the same shape", async () => {
    const dialog = await openWithMedicine();
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. Paracetamol"), { target: { value: "Crocin" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 500 mg"), { target: { value: "650 mg" } });
    fireEvent.change(within(dialog).getByPlaceholderText("e.g. 5"), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByLabelText("Morning"));

    expect(await within(dialog).findByText("Out of stock", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(rpcCalls("get_pharmacy_stock_for_names")).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Substitutes for Crocin" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this instead" }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm: use Calpol/ }));

    expect(within(dialog).getByPlaceholderText("e.g. Paracetamol")).toHaveValue("Calpol 650 mg");
    expect(within(dialog).getByPlaceholderText("e.g. 500 mg")).toHaveValue("650 mg");
    expect(within(dialog).getByPlaceholderText("e.g. 5")).toHaveValue("5");

    fireEvent.click(within(dialog).getByRole("button", { name: /^save medicine$/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: /save prescription/i }));
    await waitFor(() => expect(savedRows()).toHaveLength(1));
    const row = savedRows()[0];
    expect(row.medicines).toEqual([
      { name: "Calpol 650 mg", strength: "650 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 5, food: "after" },
    ]);
    // no stock information leaks into the stored row
    expect(JSON.stringify(row)).not.toMatch(/sellable|stock|expir|mrp|item_id/i);
    expect(Object.keys(row).sort()).not.toContain("pharmacy");
  });

  it("is a no-op without pharmacy access: no RPC at all, plain inputs", async () => {
    pharm.visible = false;
    const dialog = await openWithMedicine();
    const name = within(dialog).getByPlaceholderText("e.g. Paracetamol");
    expect(name).not.toHaveAttribute("role", "combobox");
    fireEvent.change(name, { target: { value: "Crocin" } });
    await new Promise((r) => setTimeout(r, 900));
    expect(mock.current.rpc).not.toHaveBeenCalled();
    expect(within(dialog).queryByText(/in stock|out of stock|low:/i)).toBeNull();
  });
});
