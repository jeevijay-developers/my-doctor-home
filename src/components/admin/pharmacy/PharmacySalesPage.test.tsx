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
vi.mock("@/lib/pharmacy/sales", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/sales")>()),
  fetchSalePreview: vi.fn().mockResolvedValue({ lines: [], total: 0, gst_total: 0, all_ok: true }),
}));
vi.mock("./sale/RecentSalesTab", () => ({
  default: ({ onOpenPayLater }: { onOpenPayLater?: () => void }) => <button onClick={onOpenPayLater}>recent sales stub</button>,
}));
vi.mock("./sale/OutstandingTab", () => ({
  default: ({ active, onBillCount }: { active: boolean; onBillCount?: (n: number) => void }) => (
    <button onClick={() => onBillCount?.(4)}>{active ? "pay later active" : "pay later idle"}</button>
  ),
}));

const item = (o = {}) => ({
  item_id: "i1", name: "Dolo", strength: "650", form: "tablet", pack_size: 15, is_active: true, sellable_qty: 3, nearest_expiry: "2027-01-01", mrp: 30, ...o,
});
const renderPage = () => render(<MemoryRouter><PharmacySalesPage /></MemoryRouter>);

describe("PharmacySalesPage shell", () => {
  beforeEach(() => {
    lookup.mockReset();
    access.visible = true;
    perms.dispense = true;
  });

  it("shows the New sale tab when pharmacy is visible and the caller may dispense", () => {
    renderPage();
    expect(screen.getByRole("tab", { name: /new sale/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /recent sales/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /pay later/i })).toBeInTheDocument();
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
    const input = screen.getByLabelText(/scan barcode/i);
    const scan = () => {
      fireEvent.change(input, { target: { value: "8901234567890" } });
      fireEvent.submit(input.closest("form")!);
    };
    scan();
    expect(await screen.findByLabelText(/quantity for dolo 650/i)).toHaveValue(1);
    expect(lookup).toHaveBeenCalledWith("doc-1", "8901234567890");
    scan();
    await waitFor(() => expect(screen.getByLabelText(/quantity for dolo 650/i)).toHaveValue(2));
    expect(screen.getByText(/added dolo 650/i)).toBeInTheDocument();
  });

  it("opens the Pay later tab from the Recent sales link and shows the unpaid count badge", async () => {
    renderPage();
    const mouse = (el: HTMLElement) => { el.focus(); fireEvent.mouseDown(el); fireEvent.click(el); };
    mouse(screen.getByRole("tab", { name: /recent sales/i }));
    fireEvent.click(await screen.findByText("recent sales stub"));
    const payLater = await screen.findByText("pay later active");
    fireEvent.click(payLater);
    expect(await screen.findByTestId("paylater-count")).toHaveTextContent("4");
  });
});
