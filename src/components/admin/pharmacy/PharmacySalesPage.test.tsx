import { beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PharmacySalesPage from "./PharmacySalesPage";

const access = { visible: true, loading: false };
const perms = { dispense: true };
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile, can: () => perms.dispense }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/barcodeLookup", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/barcodeLookup")>()), lookupItemByBarcode: lookup }));

const item = (o = {}) => ({
  item_id: "i1", name: "Dolo", strength: "650", form: "tablet", pack_size: 15, is_active: true, sellable_qty: 3, nearest_expiry: "2027-01-01", mrp: 30, ...o,
});
const renderPage = () => render(<MemoryRouter><PharmacySalesPage /></MemoryRouter>);
const scan = (code: string) => {
  const input = screen.getByLabelText(/scan barcode/i);
  fireEvent.change(input, { target: { value: code } });
  fireEvent.submit(input.closest("form")!);
};

describe("PharmacySalesPage", () => {
  beforeEach(() => {
    lookup.mockReset();
    access.visible = true;
    perms.dispense = true;
  });

  it("shows the new-sale form when pharmacy is visible and the caller may dispense", () => {
    renderPage();
    expect(screen.getByLabelText(/add medicine/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/scan barcode/i)).toHaveAttribute("data-scan-target");
    expect(screen.getByRole("button", { name: /record sale/i })).toBeDisabled();
  });

  it("does not render the sales UI when the pharmacy feature/permission gate is closed", () => {
    access.visible = false;
    renderPage();
    expect(screen.queryByLabelText(/add medicine/i)).not.toBeInTheDocument();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });

  it("hides the sell form from staff without pharmacy.dispense", () => {
    perms.dispense = false;
    renderPage();
    expect(screen.queryByLabelText(/add medicine/i)).not.toBeInTheDocument();
    expect(screen.getByText(/do not have permission to sell/i)).toBeInTheDocument();
  });

  it("adds a scanned item and increments the same line on a second scan", async () => {
    lookup.mockResolvedValue({ item: item(), gs1: null });
    renderPage();
    scan("8901234567890");
    expect(await screen.findByLabelText(/quantity for dolo 650/i)).toHaveValue(1);
    expect(lookup).toHaveBeenCalledWith("doc-1", "8901234567890");
    scan("8901234567890");
    await waitFor(() => expect(screen.getByLabelText(/quantity for dolo 650/i)).toHaveValue(2));
    expect(screen.getByRole("status")).toHaveTextContent(/added dolo 650/i);
  });

  it("refuses to go above the sellable stock", async () => {
    lookup.mockResolvedValue({ item: item({ sellable_qty: 1 }), gs1: null });
    renderPage();
    scan("8901234567890");
    await screen.findByLabelText(/quantity for dolo 650/i);
    scan("8901234567890");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/only 1 of dolo 650 in stock/i));
    expect(screen.getByLabelText(/quantity for dolo 650/i)).toHaveValue(1);
  });

  it("explains an unknown barcode with a Catalog link", async () => {
    lookup.mockResolvedValue(null);
    renderPage();
    scan("0000000000");
    expect(await screen.findByText(/barcode not in your catalog/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open the catalog/i })).toHaveAttribute("href", "/admin/pharmacy/catalog");
  });

  it("refuses inactive and out-of-stock items", async () => {
    lookup.mockResolvedValueOnce({ item: item({ is_active: false }), gs1: null });
    renderPage();
    scan("111111");
    expect(await screen.findByText(/inactive and cannot be sold/i)).toBeInTheDocument();
    lookup.mockResolvedValueOnce({ item: item({ sellable_qty: 0 }), gs1: null });
    scan("222222");
    expect(await screen.findByText(/out of stock/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/quantity for/i)).not.toBeInTheDocument();
  });
});
