import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SupplierFormDialog from "./SupplierFormDialog";
import { PriceChange } from "./SupplierDetailDialog";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
const m = vi.hoisted(() => ({ save: vi.fn(), terms: vi.fn() }));
vi.mock("@/lib/pharmacySuppliers", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacySuppliers")>()), saveSupplier: m.save }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), setSupplierTerms: m.terms }));

const existing = {
  id: "s1", name: "Alpha", contact_person: null, phone: null, email: null, gstin: null, address: null,
  is_active: true, drug_licence_no: null, credit_days: 10, notes: null,
};

describe("SupplierFormDialog", () => {
  beforeEach(() => { vi.clearAllMocks(); m.save.mockResolvedValue("s1"); m.terms.mockResolvedValue(undefined); });

  it("prefills when editing and saves terms against the same id", async () => {
    const onSaved = vi.fn();
    render(<SupplierFormDialog open onOpenChange={() => {}} supplier={existing} onSaved={onSaved} />);
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Alpha");
    fireEvent.change(screen.getByLabelText(/Credit days/), { target: { value: "400" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/0 to 365/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Credit days/), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.terms).toHaveBeenCalledWith("s1", "", 60, ""));
    expect(m.save).toHaveBeenCalledWith("s1", expect.any(Object));
    expect(onSaved).toHaveBeenCalledWith("s1");
  });

  it("a retry after the terms failed updates the supplier it already created, not a second one", async () => {
    m.save.mockReset().mockResolvedValue("new-1");
    m.terms.mockReset().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const onSaved = vi.fn();
    render(<SupplierFormDialog open onOpenChange={() => {}} supplier={null} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Beta" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.terms).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.terms).toHaveBeenCalledTimes(2));
    expect(m.save).toHaveBeenNthCalledWith(1, null, expect.any(Object));
    expect(m.save).toHaveBeenNthCalledWith(2, "new-1", expect.any(Object));
  });
});

describe("PriceChange", () => {
  it("states direction in words with the percentage", () => {
    const { rerender } = render(<PriceChange last={90} previous={100} />);
    expect(screen.getByText(/Down 10%/)).toBeInTheDocument();
    rerender(<PriceChange last={110} previous={100} />);
    expect(screen.getByText(/Up 10%/)).toBeInTheDocument();
    rerender(<PriceChange last={100} previous={100} />);
    expect(screen.getByText(/No change/)).toBeInTheDocument();
    rerender(<MemoryRouter><PriceChange last={5} previous={null} /></MemoryRouter>);
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
