import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { PharmacyRecallDialog } from "./PharmacyRecallDialog";
import { supabase } from "@/integrations/supabase/client";
import { fetchRecallContext, startBatchRecall } from "@/lib/pharmacy/procurement";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), fetchRecallContext: vi.fn(), startBatchRecall: vi.fn(),
}));

const rpc = supabase.rpc as unknown as ReturnType<typeof vi.fn>;
const base = { sale_id: "s1", sale_date: "2026-12-01T10:00:00Z", patient_id: "p1", patient_name: "Asha", patient_phone: "9876543210", patient_record_missing: false, qty: 10 };
const ctx = {
  batch_id: "b1", item_name: "Test Tablet", strength: "10mg", batch_number: "BATCH-1", expiry_date: "2027-03-01", stock_qty: 12, sold_qty: 30,
  suppliers: [{ name: "Acme Pharma", phone: "+91 98765 00000", received_date: "2026-10-01" }], previous_recalls: [] as { id: string; created_at: string; reason_code: "spurious" }[],
};
const result = { recall_id: "r1", patients_notified: 1, stock_zeroed: 12, anonymous_sales: 1, unreachable_sales: 0, supplier_name: "Acme Pharma" };

const renderDialog = (props: Partial<React.ComponentProps<typeof PharmacyRecallDialog>> = {}) =>
  render(<PharmacyRecallDialog batchId="b1" batchNumber="BATCH-1" itemName="Test Tablet" onClose={() => {}} {...props} />);
const button = () => screen.getByRole("button", { name: "Recall batch" });
const fill = (reason: string, typed = "batch-1", note = "") => {
  fireEvent.change(screen.getByLabelText(/reason for the recall/i), { target: { value: reason } });
  if (note) fireEvent.change(screen.getByLabelText(/^note/i), { target: { value: note } });
  fireEvent.change(screen.getByLabelText(/type the batch number/i), { target: { value: typed } });
};

describe("PharmacyRecallDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchRecallContext).mockResolvedValue(ctx);
    rpc.mockResolvedValue({ data: [base, { ...base, sale_id: "s2", patient_id: null, patient_name: null, patient_phone: null }], error: null });
    vi.mocked(startBatchRecall).mockResolvedValue(result);
  });

  it("shows context, supplier call link and the affected sales summary", async () => {
    renderDialog();
    expect(await screen.findByText(/1 patient will be notified/i)).toBeInTheDocument();
    expect(screen.getByText(/1 anonymous sale cannot be notified/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /call supplier/i })).toHaveAttribute("href", "tel:+919876500000");
    expect(rpc).toHaveBeenCalledWith("get_batch_recall_trace", { _batch_id: "b1" });
  });

  it("warns when the batch was recalled before", async () => {
    vi.mocked(fetchRecallContext).mockResolvedValue({ ...ctx, previous_recalls: [{ id: "r0", created_at: "2026-11-01T00:00:00Z", reason_code: "spurious" }] });
    renderDialog();
    expect(await screen.findByText(/recalled before/i)).toBeInTheDocument();
  });

  it("keeps the button disabled while loading", () => {
    vi.mocked(fetchRecallContext).mockReturnValue(new Promise(() => {}));
    renderDialog();
    expect(button()).toBeDisabled();
  });

  it("needs a reason", async () => {
    renderDialog();
    await screen.findByText(/1 patient will be notified/i);
    fill("");
    expect(button()).toBeDisabled();
    fill("spurious");
    expect(button()).toBeEnabled();
  });

  it("needs a note when the reason is Other", async () => {
    renderDialog();
    await screen.findByText(/1 patient will be notified/i);
    fill("other");
    expect(button()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^note/i), { target: { value: "lot withdrawn" } });
    expect(button()).toBeEnabled();
  });

  it("needs the batch number typed exactly, ignoring case", async () => {
    renderDialog();
    await screen.findByText(/1 patient will be notified/i);
    fill("spurious", "BATCH-");
    expect(button()).toBeDisabled();
    fill("spurious", "Batch-1");
    expect(button()).toBeEnabled();
  });

  it("sends the recall, shows the result and refreshes", async () => {
    const onRecalled = vi.fn();
    const onClose = vi.fn();
    renderDialog({ onRecalled, onClose });
    await screen.findByText(/1 patient will be notified/i);
    fill("manufacturer_recall", "batch-1", "lot withdrawn");
    fireEvent.click(button());
    expect(await screen.findByText(/recall recorded/i)).toBeInTheDocument();
    expect(startBatchRecall).toHaveBeenCalledWith("b1", "manufacturer_recall", "lot withdrawn");
    expect(onRecalled).toHaveBeenCalled();
    expect(screen.getByText(/return the stock to acme pharma/i)).toBeInTheDocument();
    expect(screen.getByText(/1 anonymous sale could not be reached/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /print recall record/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a plain error and stays open when the recall fails", async () => {
    vi.mocked(startBatchRecall).mockRejectedValue(new Error("NOTE_REQUIRED"));
    renderDialog();
    await screen.findByText(/1 patient will be notified/i);
    fill("spurious");
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByText(/add a note when the reason is other/i)).toBeInTheDocument());
    expect(screen.queryByText(/recall recorded/i)).not.toBeInTheDocument();
  });
});
