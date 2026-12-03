import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import PharmacyRecallPage from "./PharmacyRecallPage";
import { fetchBatchPage } from "@/lib/pharmacy/inventoryList";
import { fetchRecallHistory } from "@/lib/pharmacy/procurement";

const state = { visible: true, can: true };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: state.visible, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ can: () => state.can, profile: { id: "doc1" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(() => new Promise(() => {})) } }));
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()), fetchBatchPage: vi.fn() }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), fetchRecallHistory: vi.fn(), fetchRecallContext: vi.fn(() => new Promise(() => {})),
}));

const batch = { id: "b1", doctor_id: "doc1", item_id: "i1", item_name: "Paracetamol", strength: "500mg", form: null, item_is_active: true, batch_number: "PX-9", expiry_date: "2027-01-01", mrp: 2, stock_qty: 40, shelf_location: null, created_at: "", days_to_expiry: 100, expiry_status: "ok" as const };

describe("PharmacyRecallPage", () => {
  beforeEach(() => {
    state.visible = true; state.can = true;
    vi.mocked(fetchBatchPage).mockReset().mockResolvedValue({ rows: [batch], total: 1 });
    vi.mocked(fetchRecallHistory).mockReset().mockResolvedValue({ total: 0, rows: [] });
  });

  it("renders for a user with pharmacy.manage", async () => {
    render(<PharmacyRecallPage />);
    expect(screen.getByPlaceholderText(/search by medicine or batch number/i)).toBeInTheDocument();
    expect((await screen.findAllByText("Paracetamol 500mg")).length).toBeGreaterThan(0);
    expect(fetchBatchPage).toHaveBeenCalledWith("doc1", { search: "", status: "all", showEmpty: false, itemId: null }, 0);
  });

  it("refuses without pharmacy.manage", () => {
    state.can = false;
    render(<PharmacyRecallPage />);
    expect(screen.queryByPlaceholderText(/search by medicine/i)).not.toBeInTheDocument();
    expect(screen.getByText(/do not have access/i)).toBeInTheDocument();
  });

  it("refuses when the pharmacy feature is not visible", () => {
    state.visible = false;
    render(<PharmacyRecallPage />);
    expect(screen.getByText(/do not have access/i)).toBeInTheDocument();
  });

  it("searches on the server and applies the filter chips", async () => {
    render(<PharmacyRecallPage />);
    await screen.findAllByText("Paracetamol 500mg");
    fireEvent.change(screen.getByPlaceholderText(/search by medicine/i), { target: { value: "px" } });
    await waitFor(() => expect(fetchBatchPage).toHaveBeenCalledWith("doc1", expect.objectContaining({ search: "px" }), 0));
    fireEvent.click(screen.getByRole("button", { name: "Expired" }));
    await waitFor(() => expect(fetchBatchPage).toHaveBeenCalledWith("doc1", expect.objectContaining({ status: "expired", showEmpty: false }), 0));
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(fetchBatchPage).toHaveBeenCalledWith("doc1", expect.objectContaining({ status: "all", showEmpty: true }), 0));
  });

  it("opens the recall dialog for a batch", async () => {
    render(<PharmacyRecallPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: /recall paracetamol 500mg batch px-9/i }))[0]);
    expect(await screen.findByText(/recall batch px-9/i)).toBeInTheDocument();
  });

  it("shows the history tab", async () => {
    render(<PharmacyRecallPage />);
    const tab = screen.getByRole("tab", { name: "Recall history" });
    tab.focus();
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    expect(await screen.findByText("No recalls yet.")).toBeInTheDocument();
    expect(fetchRecallHistory).toHaveBeenCalledWith("doc1", 0);
  });
});
