import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DispenseDialog } from "./DispenseDialog";

const dispenseMock = vi.fn();
const tables: Record<string, { data: unknown[]; error: null }> = {};
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["eq", "neq", "order", "limit"]) chain[m] = () => chain;
      chain.maybeSingle = () => Promise.resolve({ data: { patient_id: "p1", consult_mode: null }, error: null });
      chain.select = (cols: string) => { if (t === "pharmacy_items") selects.calls.push(cols); return chain; };
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve(tables[t]).then(res);
      return chain;
    },
  },
}));
const safetyCheck = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/rx/safetyApi", async (orig) => ({
  ...(await orig<typeof import("@/lib/rx/safetyApi")>()), checkSafety: (...a: unknown[]) => safetyCheck.run(...a),
}));
vi.mock("@/lib/pharmacy/dispensing", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/dispensing")>();
  return { ...actual, dispensePrescription: (...a: unknown[]) => dispenseMock(...a) };
});
const rx = vi.hoisted(() => ({ subs: vi.fn(), search: vi.fn() }));
vi.mock("@/lib/pharmacy/rxStock", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/rxStock")>();
  return { ...actual, getPharmacySubstitutes: (...a: unknown[]) => rx.subs(...a), searchPharmacyForPrescribing: (...a: unknown[]) => rx.search(...a) };
});
const status = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/pharmacy/rxDispense", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/rxDispense")>();
  return { ...actual, fetchRxStatus: () => Promise.resolve(status.value) };
});
const sales = vi.hoisted(() => ({ preview: vi.fn(), detail: vi.fn(), paid: vi.fn() }));
vi.mock("@/lib/pharmacy/sales", async (orig) => {
  const actual = await orig<typeof import("@/lib/pharmacy/sales")>();
  return {
    ...actual,
    fetchSalePreview: (...a: unknown[]) => sales.preview(...a),
    fetchSaleDetail: (...a: unknown[]) => sales.detail(...a),
    markSalePaid: (...a: unknown[]) => sales.paid(...a),
  };
});
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => ({ licenceNo: null, pharmacistReg: null }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "clinic-1" }, can: () => true }) }));
const erxState = vi.hoisted(() => ({ value: { enabled: false, loading: false } }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => erxState.value }));
const selects = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const meds = [
  { name: "Tab Crocin 650", strength: "", morning: 1 as const, afternoon: 0 as const, evening: 1 as const, durationDays: 3, food: "after" as const },
];

const freshStatus = (over: Record<string, unknown> = {}) => ({
  state: "none", issued_on: "2026-12-08", today: "2026-12-08", legacy: false, medicines: [], sales: [], ...over,
});
const okPreview = (total = 120) => ({
  total, gst_total: 6, all_ok: true,
  lines: [{ item_id: "i1", name: "Crocin", ok: true, error: null, amount: total, gst_amount: 6, nearest_expiry: "2027-05-01", schedule_class: null, batches: [] }],
});

function setup(opts: { stock?: number; status?: unknown; medicines?: Array<(typeof meds)[number] & { drug_id?: string }>; items?: unknown[] } = {}) {
  tables.pharmacy_items = { error: null, data: opts.items ?? [
    { id: "i1", name: "Crocin", brand_name: null, generic_name: "Paracetamol", strength: "650mg", unit_of_measure: "tablet" },
    { id: "i2", name: "Calpol", brand_name: null, generic_name: "Paracetamol", strength: "650mg", unit_of_measure: "tablet" },
  ] };
  tables.pharmacy_sellable_batches = { error: null, data: [{ item_id: "i1", stock_qty: opts.stock ?? 20 }, { item_id: "i2", stock_qty: 50 }] };
  status.value = opts.status ?? freshStatus();
  const onDispensed = vi.fn();
  render(
    <MemoryRouter>
      <DispenseDialog open onOpenChange={vi.fn()} prescriptionId="rx-1" medicines={opts.medicines ?? meds} onDispensed={onDispensed} />
    </MemoryRouter>,
  );
  return onDispensed;
}

describe("DispenseDialog", () => {
  beforeEach(() => {
    dispenseMock.mockReset(); sales.preview.mockReset(); sales.detail.mockReset(); sales.paid.mockReset();
    sales.preview.mockResolvedValue(okPreview());
    sales.detail.mockResolvedValue({ id: "sale-12345678", total_amount: 120, gst_amount: 6, payment_status: "paid", payment_method: "cash", invoice_number: "INV-1", label_number: null, lines: [], created_at: "2026-12-08T10:00:00Z" });
    localStorage.clear();
    erxState.value = { enabled: false, loading: false };
    selects.calls = [];
    safetyCheck.run.mockReset().mockResolvedValue({ ok: true, checked: { rules: 1, kinds: ["allergy"], version: 1 }, alerts: [] });
  });

  it("says dispensing is still possible after a failed check only when no serious alert needs its tick", async () => {
    erxState.value = { enabled: true, loading: false };
    safetyCheck.run.mockResolvedValue({
      ok: true, checked: { rules: 1, kinds: ["allergy"], version: 1 },
      alerts: [{ tier: "block", code: "ALLERGY_DIRECT", line: 0, message: "Recorded allergy", source: "s" }],
    });
    setup();
    const tick = await screen.findByRole("checkbox", { name: /I have checked this alert/ });
    safetyCheck.run.mockResolvedValue({ ok: false, error: "X" });
    fireEvent.focus(window);
    await screen.findByText(/Safety check unavailable/);
    const panel = screen.getByRole("region", { name: "Safety checks" });
    expect(panel).toHaveTextContent("The latest check failed. Earlier alerts are kept; tick each serious one to dispense.");
    expect(panel).not.toHaveTextContent(/You can still dispense/);
    fireEvent.click(tick);
    expect(panel).toHaveTextContent(/You can still dispense/);
  });

  describe("drug id", () => {
    const DRUG = "22222222-2222-4222-8222-222222222222";
    const linkedItems = [
      { id: "i1", name: "Crocin", brand_name: null, generic_name: "Paracetamol", strength: "650mg", unit_of_measure: "tablet", master_drug_id: null },
      { id: "i9", name: "Zedex Pharma 650", brand_name: null, generic_name: null, strength: "650mg", unit_of_measure: "tablet", master_drug_id: DRUG },
    ];
    const drugMeds = [{ ...meds[0], drug_id: DRUG }];

    it("with smart prescribing on, a line with a drug id preselects the item linked to that drug", async () => {
      erxState.value = { enabled: true, loading: false };
      setup({ items: linkedItems, medicines: drugMeds });
      await screen.findByLabelText(/quantity for/i);
      expect(selects.calls[0]).toContain("master_drug_id");
      await waitFor(() => expect(sales.preview).toHaveBeenCalled());
      expect(sales.preview.mock.calls[0][1]).toEqual([{ itemId: "i9", qty: 6 }]);
    });

    it("with smart prescribing off, the drug id is ignored and the old select and match are used", async () => {
      setup({ items: linkedItems, medicines: drugMeds });
      await screen.findByLabelText(/quantity for/i);
      expect(selects.calls[0]).not.toContain("master_drug_id");
      await waitFor(() => expect(sales.preview).toHaveBeenCalled());
      expect(sales.preview.mock.calls[0][1]).toEqual([{ itemId: "i1", qty: 6 }]);
    });

    it("a remembered item linked to the same drug still wins over the drug id", async () => {
      erxState.value = { enabled: true, loading: false };
      localStorage.setItem("pharmacy.dispenseMatch.clinic-1", JSON.stringify({ crocin: "i8" }));
      const items = [
        ...linkedItems,
        { id: "i8", name: "Crocin Advance", brand_name: null, generic_name: null, strength: "650mg", unit_of_measure: "tablet", master_drug_id: DRUG },
      ];
      setup({ items, medicines: drugMeds });
      await screen.findByLabelText(/quantity for/i);
      await waitFor(() => expect(sales.preview).toHaveBeenCalled());
      expect(sales.preview.mock.calls[0][1]).toEqual([{ itemId: "i8", qty: 6 }]);
    });

    it("an unlinked remembered item does not override an item linked to the line's drug", async () => {
      erxState.value = { enabled: true, loading: false };
      localStorage.setItem("pharmacy.dispenseMatch.clinic-1", JSON.stringify({ crocin: "i1" }));
      setup({ items: linkedItems, medicines: drugMeds });
      await screen.findByLabelText(/quantity for/i);
      await waitFor(() => expect(sales.preview).toHaveBeenCalled());
      expect(sales.preview.mock.calls[0][1]).toEqual([{ itemId: "i9", qty: 6 }]);
    });

    it("with smart prescribing off, a remembered match is used as before", async () => {
      localStorage.setItem("pharmacy.dispenseMatch.clinic-1", JSON.stringify({ crocin: "i1" }));
      setup({ items: linkedItems, medicines: drugMeds });
      await screen.findByLabelText(/quantity for/i);
      await waitFor(() => expect(sales.preview).toHaveBeenCalled());
      expect(sales.preview.mock.calls[0][1]).toEqual([{ itemId: "i1", qty: 6 }]);
    });
  });

  it("a remembered item linked to another drug does not override the line's drug id", async () => {
    const D500 = "11111111-1111-4111-8111-111111111111";
    const D650 = "22222222-2222-4222-8222-222222222222";
    erxState.value = { enabled: true, loading: false };
    localStorage.setItem("pharmacy.dispenseMatch.clinic-1", JSON.stringify({ dolo: "d500" }));
    const items = [
      { id: "d500", name: "Dolo 500", brand_name: null, generic_name: null, strength: "500mg", unit_of_measure: "tablet", master_drug_id: D500 },
      { id: "d650", name: "Dolo 650", brand_name: null, generic_name: null, strength: "650mg", unit_of_measure: "tablet", master_drug_id: D650 },
    ];
    setup({ items, medicines: [{ ...meds[0], name: "Tab Dolo 650", drug_id: D650 }] });
    await screen.findByLabelText(/quantity for/i);
    await waitFor(() => expect(sales.preview).toHaveBeenCalled());
    expect(sales.preview.mock.calls[0][1]).toEqual([{ itemId: "d650", qty: 6 }]);
  });

  it("auto-matches, shows the live price, and dispenses with cash and the prescribed name", async () => {
    dispenseMock.mockResolvedValueOnce("sale-12345678");
    const onDispensed = setup();
    expect(await screen.findByText("20 available")).toBeInTheDocument();
    expect(screen.getByLabelText(/quantity for/i)).toHaveValue(6);
    const btn = await screen.findByRole("button", { name: /Dispense and collect/ });
    await waitFor(() => expect(btn).toHaveTextContent("₹120"));
    fireEvent.click(btn);
    await waitFor(() => expect(onDispensed).toHaveBeenCalledWith("sale-12345678"));
    expect(dispenseMock).toHaveBeenCalledWith("rx-1", [{ itemId: "i1", qty: 6, prescribedName: "Tab Crocin 650" }],
      { paymentMethod: "cash", paymentReference: undefined, confirmRepeat: false });
    expect(localStorage.getItem("pharmacy.dispenseMatch.clinic-1")).toContain("i1");
    expect(await screen.findByTestId("dispense-done")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Print bill" })).toBeInTheDocument();
  });

  it("pay later sends no method", async () => {
    dispenseMock.mockResolvedValueOnce("sale-12345678");
    setup();
    await screen.findByText("20 available");
    fireEvent.click(screen.getByRole("button", { name: "Pay later" }));
    fireEvent.click(screen.getByRole("button", { name: "Dispense, pay later" }));
    await waitFor(() => expect(dispenseMock).toHaveBeenCalled());
    expect(dispenseMock.mock.calls[0][2]).toEqual({ paymentMethod: undefined, paymentReference: undefined, confirmRepeat: false });
  });

  it("sends the UPI reference", async () => {
    dispenseMock.mockResolvedValueOnce("sale-12345678");
    setup();
    await screen.findByText("20 available");
    fireEvent.click(screen.getByRole("button", { name: "UPI" }));
    fireEvent.change(screen.getByLabelText(/reference/i), { target: { value: "123456789012" } });
    fireEvent.click(screen.getByRole("button", { name: /Dispense and collect/ }));
    await waitFor(() => expect(dispenseMock).toHaveBeenCalled());
    expect(dispenseMock.mock.calls[0][2]).toMatchObject({ paymentMethod: "upi", paymentReference: "123456789012" });
  });

  it("blocks over-selling and out-of-stock", async () => {
    setup({ stock: 4 });
    expect(await screen.findByText("Only 4 available")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Dispense and collect/ })).toBeDisabled();
  });

  it("blocks when the price preview says a line cannot be filled", async () => {
    sales.preview.mockResolvedValue({ total: 0, gst_total: 0, all_ok: false, lines: [{ item_id: "i1", name: "Crocin", ok: false, error: "INSUFFICIENT_STOCK", amount: 0, gst_amount: 0, nearest_expiry: null, schedule_class: null, batches: [] }] });
    setup();
    await screen.findByText("20 available");
    await waitFor(() => expect(screen.getByRole("button", { name: /Dispense and collect/ })).toBeDisabled());
  });

  it("out of stock: the pharmacist swaps in a substitute and the record shows prescribed vs dispensing", async () => {
    dispenseMock.mockResolvedValueOnce("sale-12345678");
    rx.subs.mockResolvedValue([{ itemId: "i2", name: "Calpol", strength: "650mg", form: "tablet", genericName: "Paracetamol", scheduleClass: null, sellableQty: 50, nearestExpiry: "2027-05-01", expiring90Qty: 0, mrp: 20 }]);
    const onDispensed = setup({ stock: 0 });
    expect(await screen.findByText("Out of stock")).toBeInTheDocument();
    expect(screen.queryByTestId("dispense-record-0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Substitutes for Tab Crocin 650" }));
    expect(rx.subs).toHaveBeenCalledWith("clinic-1", "i1");
    fireEvent.click(await screen.findByRole("button", { name: "Use this instead" }));
    expect(screen.getByRole("button", { name: /Dispense and collect/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Confirm: use Calpol/ }));
    expect(await screen.findByText("50 available")).toBeInTheDocument();
    expect(screen.getByTestId("dispense-record-0")).toHaveTextContent("Prescribed: Tab Crocin 650, dispensing: Calpol 650mg");
    fireEvent.click(screen.getByRole("button", { name: /Dispense and collect/ }));
    await waitFor(() => expect(onDispensed).toHaveBeenCalled());
    expect(dispenseMock.mock.calls[0][1]).toEqual([{ itemId: "i2", qty: 6, prescribedName: "Tab Crocin 650" }]);
  });

  it("unmatched medicine: offers an in-stock search by the prescribed name", async () => {
    rx.search.mockResolvedValue([{ itemId: "i2", name: "Calpol", strength: "650mg", form: "tablet", genericName: null, scheduleClass: null, sellableQty: 50, nearestExpiry: null, expiring90Qty: 0, mrp: null }]);
    setup({ medicines: [{ ...meds[0], name: "Zzyx" }] });
    expect(await screen.findByText(/not matched yet/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Find in-stock items for Zzyx" }));
    expect(rx.search).toHaveBeenCalledWith("clinic-1", "Zzyx");
    fireEvent.click(await screen.findByRole("button", { name: "Use this instead" }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm: use Calpol/ }));
    expect(await screen.findByText("50 available")).toBeInTheDocument();
    expect(screen.getByTestId("dispense-record-0")).toHaveTextContent("Prescribed: Zzyx, dispensing: Calpol 650mg");
  });

  it("partly dispensed: starts with the remaining quantity and needs no confirmation", async () => {
    setup({ status: freshStatus({
      state: "partial",
      medicines: [{ key: "tab crocin 650", name: "Tab Crocin", strength: "650", prescribed_qty: 6, dispensed_qty: 4, remaining_qty: 2, done: false }],
      sales: [{ id: "s1", created_at: "2026-12-07T10:00:00Z", label_number: null, invoice_number: null, payment_status: "paid", payment_method: "cash", total_amount: 40 }],
    }) });
    expect(await screen.findByText(/partly dispensed on/i)).toBeInTheDocument();
    expect(screen.getByTestId("dispensed-0")).toHaveTextContent("4 of 6 given, 2 left");
    expect(screen.getByLabelText(/quantity for/i)).toHaveValue(2);
    expect(screen.queryByLabelText(/dispense this prescription again/i)).toBeNull();
    expect(screen.getByRole("button", { name: /Dispense and collect/ })).not.toBeDisabled();
  });

  it("fully dispensed medicine starts skipped; ticking it back needs the repeat confirmation", async () => {
    dispenseMock.mockResolvedValueOnce("sale-12345678");
    setup({ status: freshStatus({
      state: "full",
      medicines: [{ key: "tab crocin 650", name: "Tab Crocin", strength: "650", prescribed_qty: 6, dispensed_qty: 6, remaining_qty: 0, done: true }],
      sales: [{ id: "s1", created_at: "2026-12-07T10:00:00Z", label_number: null, invoice_number: null, payment_status: "paid", payment_method: "cash", total_amount: 60 }],
    }) });
    expect(await screen.findByText(/already dispensed on/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Dispense and collect/ })).toBeDisabled(); // everything skipped
    fireEvent.click(screen.getByLabelText(/skip this medicine/i));
    await screen.findByText("20 available");
    expect(screen.getByRole("button", { name: /Dispense and collect/ })).toBeDisabled(); // needs the box
    fireEvent.click(screen.getByLabelText(/dispense this prescription again/i));
    fireEvent.click(screen.getByRole("button", { name: /Dispense and collect/ }));
    await waitFor(() => expect(dispenseMock).toHaveBeenCalled());
    expect(dispenseMock.mock.calls[0][2]).toMatchObject({ confirmRepeat: true });
  });

  it("shows a banner for a prescription older than 30 days", async () => {
    setup({ status: freshStatus({ issued_on: "2026-10-01" }) });
    expect(await screen.findByTestId("old-rx")).toHaveTextContent("68 days old");
  });

  it("shows a mapped error from the database", async () => {
    dispenseMock.mockRejectedValueOnce(new Error("INSUFFICIENT_STOCK"));
    setup();
    await screen.findByText("20 available");
    fireEvent.click(await screen.findByRole("button", { name: /Dispense and collect/ }));
    expect(await screen.findByText(/not enough stock/i)).toBeInTheDocument();
  });

  it("if the server says it was dispensed meanwhile, it asks for the repeat confirmation", async () => {
    dispenseMock.mockRejectedValueOnce(new Error("ALREADY_DISPENSED"));
    setup();
    await screen.findByText("20 available");
    fireEvent.click(await screen.findByRole("button", { name: /Dispense and collect/ }));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: /Dispense and collect/ })).toBeDisabled();
  });
});
