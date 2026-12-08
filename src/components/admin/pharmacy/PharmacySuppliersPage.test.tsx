import { beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PharmacySuppliersPage from "./PharmacySuppliersPage";

const access = { visible: true, loading: false };
const perms = { write: true, isStaff: false };
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: stableProfile, isStaff: perms.isStaff, can: () => perms.write }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

const m = vi.hoisted(() => ({
  overview: vi.fn(), detail: vi.fn(), terms: vi.fn(), save: vi.fn(), csv: vi.fn(),
}));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/procurement")>()),
  fetchSuppliersOverview: m.overview, fetchSupplierDetail: m.detail, setSupplierTerms: m.terms,
}));
vi.mock("@/lib/pharmacySuppliers", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacySuppliers")>()), saveSupplier: m.save,
}));
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()), downloadCsv: m.csv,
}));

const sup = (o = {}) => ({
  id: "s1", name: "Alpha Pharma", contact_person: "Ravi", phone: "98765 43210", email: "a@b.in", gstin: "27ABCDE1234F1Z5",
  address: "Pune", is_active: true, drug_licence_no: "DL-1", credit_days: 30, notes: "n", po_count: 4, open_po_count: 2,
  last_order_date: "2026-11-20", last_received_date: "2026-11-25", received_value: 12500, ...o,
});
const detail = (o = {}) => ({
  ...sup(), recent_pos: [{ id: "p1", po_number: "PO-1", status: "sent", order_date: "2026-11-20", value: 500 }],
  recent_grns: [{ id: "g1", grn_number: "GRN-1", received_date: "2026-11-25", supplier_invoice_number: "INV-77", value: 400 }],
  item_prices: [{ item_id: "i1", name: "Dolo", strength: "650", last_unit_cost: 11, last_mrp: 20, last_date: "2026-11-25", previous_unit_cost: 10 }],
  ...o,
});
const renderPage = () => render(<MemoryRouter><PharmacySuppliersPage /></MemoryRouter>);

describe("PharmacySuppliersPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.visible = true;
    perms.write = true;
    perms.isStaff = false;
    m.overview.mockResolvedValue([sup(), sup({ id: "s2", name: "Beta Meds", is_active: false, phone: "022-2345678", open_po_count: 1, received_value: 500 })]);
    m.detail.mockResolvedValue(detail());
    m.save.mockResolvedValue("s-new");
    m.terms.mockResolvedValue(undefined);
  });

  it("renders the list, summary and phone links", async () => {
    renderPage();
    expect((await screen.findAllByText("Alpha Pharma")).length).toBeGreaterThan(0);
    expect(m.overview).toHaveBeenCalledWith("doc-1", "", "");
    const summary = screen.getByLabelText("Summary");
    expect(within(summary).getByText("₹13,000")).toBeInTheDocument();
    expect(within(summary).getByText("3")).toBeInTheDocument();
    expect(screen.getAllByLabelText("WhatsApp Alpha Pharma")[0]).toHaveAttribute("href", "https://wa.me/919876543210");
    expect(screen.queryByLabelText("WhatsApp Beta Meds")).not.toBeInTheDocument();
    expect(screen.getAllByLabelText("Call Alpha Pharma")[0]).toHaveAttribute("href", "tel:9876543210");
  });

  it("debounces search and passes status to the server", async () => {
    renderPage();
    await screen.findAllByText("Alpha Pharma");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(screen.getByLabelText("Search suppliers"), { target: { value: "alp" } });
    expect(m.overview).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(350); });
    vi.useRealTimers();
    await waitFor(() => expect(m.overview).toHaveBeenLastCalledWith("doc-1", "alp", ""));
    fireEvent.click(screen.getByRole("button", { name: "Inactive" }));
    await waitFor(() => expect(m.overview).toHaveBeenLastCalledWith("doc-1", "alp", "inactive"));
  });

  it("shows the empty state with a call to action", async () => {
    m.overview.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText("No suppliers yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /add your first supplier/i }));
    expect(await screen.findByRole("dialog", { name: /add supplier/i })).toBeInTheDocument();
  });

  it("shows an error and retries", async () => {
    m.overview.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect((await screen.findAllByText("Alpha Pharma")).length).toBeGreaterThan(0);
  });

  it("hides Add and Edit for view-only staff", async () => {
    perms.isStaff = true;
    perms.write = false;
    renderPage();
    fireEvent.click((await screen.findAllByText("Alpha Pharma"))[0]);
    await screen.findByText("Recent orders");
    expect(screen.queryByRole("button", { name: /add supplier/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
  });

  it("opens detail with receipts and price change", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByText("Alpha Pharma"))[0]);
    expect(await screen.findByText(/Invoice INV-77/)).toBeInTheDocument();
    expect(screen.getByText(/Up 10%/)).toBeInTheDocument();
    expect(m.detail).toHaveBeenCalledWith("s1");
  });

  it("opens the detail when any part of the row is clicked, but not when a phone link is", async () => {
    renderPage();
    const cell = (await screen.findAllByText("Alpha Pharma"))[0].closest("tr")!.querySelectorAll("td")[3];
    fireEvent.click(cell);
    await waitFor(() => expect(m.detail).toHaveBeenCalledWith("s1"));
    m.detail.mockClear();
    fireEvent.click(screen.getAllByRole("link", { name: /\d{5}/ })[0]);
    expect(m.detail).not.toHaveBeenCalled();
  });

  it("confirms before deactivating", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByText("Alpha Pharma"))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate" }));
    expect(await screen.findByText(/open purchase orders and past receipts are kept/i)).toBeInTheDocument();
    expect(m.save).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(m.save).toHaveBeenCalledWith("s1", expect.objectContaining({ name: "Alpha Pharma" }), false));
  });

  it("validates GSTIN, phone and email inline and does not save", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /add supplier/i }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "New Co" } });
    fireEvent.change(screen.getByLabelText("GSTIN"), { target: { value: "bad" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/GSTIN must be 15 characters/)).toBeInTheDocument();
    expect(screen.getByText(/7 to 15 digits/)).toBeInTheDocument();
    expect(screen.getByText(/valid email/)).toBeInTheDocument();
    expect(m.save).not.toHaveBeenCalled();
  });

  it("creates the supplier then sets terms with the new id", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /add supplier/i }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "New Co" } });
    fireEvent.change(screen.getByLabelText("GSTIN"), { target: { value: "27abcde1234f1z5" } });
    fireEvent.change(screen.getByLabelText("Drug licence number"), { target: { value: "DL-9" } });
    fireEvent.change(screen.getByLabelText(/Credit days/), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.terms).toHaveBeenCalledWith("s-new", "DL-9", 45, ""));
    expect(m.save).toHaveBeenCalledWith(null, expect.objectContaining({ name: "New Co", gstin: "27ABCDE1234F1Z5" }));
    expect(m.save.mock.invocationCallOrder[0]).toBeLessThan(m.terms.mock.invocationCallOrder[0]);
  });

  it("shows a server error in the form", async () => {
    m.save.mockRejectedValue({ message: "DUPLICATE_SUPPLIER" });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /add supplier/i }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Alpha Pharma" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/already exists/)).toBeInTheDocument();
    expect(m.terms).not.toHaveBeenCalled();
  });

  it("exports the loaded list as CSV", async () => {
    renderPage();
    await screen.findAllByText("Alpha Pharma");
    fireEvent.click(screen.getByRole("button", { name: /export csv/i }));
    expect(m.csv).toHaveBeenCalledWith("pharmacy-suppliers.csv", expect.stringContaining("Alpha Pharma"));
  });

  it("blocks the screen when pharmacy is not available", () => {
    access.visible = false;
    renderPage();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });
});
