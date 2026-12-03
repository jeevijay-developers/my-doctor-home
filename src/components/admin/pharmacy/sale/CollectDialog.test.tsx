import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import CollectDialog from "./CollectDialog";
import type { OutstandingCustomer } from "@/lib/pharmacy/outstanding";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const out = vi.hoisted(() => ({ collectBills: vi.fn() }));
vi.mock("@/lib/pharmacy/outstanding", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/outstanding")>()), ...out }));

const customer: OutstandingCustomer = {
  key: "c1", patient_id: "p1", name: "Asha Rao", phone: "9876543210", bill_count: 2, total: 300, oldest_at: "2026-11-20T10:00:00Z", oldest_days: 12,
  bills: [
    { id: "b1", label_number: 1, invoice_number: "INV-1", created_at: "2026-11-20T10:00:00Z", days: 12, amount: 100 },
    { id: "b2", label_number: 2, invoice_number: null, created_at: "2026-12-01T10:00:00Z", days: 2, amount: 200 },
  ],
};
const onClose = vi.fn();
const onCollected = vi.fn();
const renderDlg = () => render(<CollectDialog customer={customer} onClose={onClose} onCollected={onCollected} />);

beforeEach(() => { vi.clearAllMocks(); out.collectBills.mockResolvedValue(2); });

describe("CollectDialog", () => {
  it("ticks every bill by default and shows the total and the no-reference note", () => {
    renderDlg();
    expect(screen.getByLabelText("Select bill INV-1")).toBeChecked();
    expect(screen.getByLabelText("Select bill #2")).toBeChecked();
    expect(screen.getByText(/Selected total/)).toHaveTextContent("₹300.00");
    expect(screen.getByText(/No payment reference is recorded/)).toBeInTheDocument();
  });

  it("collects the chosen bills with the chosen method", async () => {
    renderDlg();
    fireEvent.click(screen.getByLabelText("Select bill INV-1"));
    expect(screen.getByText(/Selected total/)).toHaveTextContent("₹200.00");
    fireEvent.click(screen.getByRole("button", { name: "UPI" }));
    fireEvent.click(screen.getByRole("button", { name: /^Collect/ }));
    await waitFor(() => expect(out.collectBills).toHaveBeenCalledWith(["b2"], "upi"));
    await waitFor(() => expect(onCollected).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith("Collected ₹200.00 on 2 bills");
    expect(onClose).toHaveBeenCalled();
  });

  it("disables Collect when nothing is selected", () => {
    renderDlg();
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.getByRole("button", { name: /^Collect/ })).toBeDisabled();
  });

  it("shows a plain sentence when the server refuses", async () => {
    out.collectBills.mockRejectedValue(new Error("ALREADY_PAID"));
    renderDlg();
    fireEvent.click(screen.getByRole("button", { name: /^Collect/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already paid/i);
    expect(onCollected).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
