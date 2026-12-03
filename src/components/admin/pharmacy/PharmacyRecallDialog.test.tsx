import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { PharmacyRecallDialog } from "./PharmacyRecallDialog";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const rpc = supabase.rpc as unknown as ReturnType<typeof vi.fn>;
const base = { sale_id: "s1", sale_date: "2026-12-01T10:00:00Z", patient_id: "p1", patient_name: "Asha", patient_phone: "9876543210", patient_record_missing: false, qty: 10 };
const renderDialog = (onClose = () => {}) =>
  render(<PharmacyRecallDialog batchId="b1" batchNumber="BATCH-1" itemName="Test Tablet" onClose={onClose} />);

describe("PharmacyRecallDialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the anonymous count apart from the reachable count", async () => {
    rpc.mockResolvedValueOnce({
      data: [base, { ...base, sale_id: "s2", patient_id: null, patient_name: null, patient_phone: null }],
      error: null,
    });
    renderDialog();
    await waitFor(() => expect(screen.getByText(/1 patient will be notified/i)).toBeInTheDocument());
    expect(screen.getByText(/1 anonymous sale cannot be notified/i)).toBeInTheDocument();
  });

  it("shows a deleted patient record distinctly from an anonymous sale", async () => {
    rpc.mockResolvedValueOnce({
      data: [{ ...base, patient_name: null, patient_phone: null, patient_record_missing: true }],
      error: null,
    });
    renderDialog();
    await waitFor(() => expect(screen.getByText(/1 sale: patient record no longer available/i)).toBeInTheDocument());
    expect(screen.queryByText(/anonymous sale/i)).not.toBeInTheDocument();
  });

  it("sends the recall with the note and closes", async () => {
    rpc.mockResolvedValueOnce({ data: [base], error: null });
    rpc.mockResolvedValueOnce({ data: 1, error: null });
    const onClose = vi.fn();
    renderDialog(onClose);
    await waitFor(() => expect(screen.getByText(/1 patient will be notified/i)).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText(/internal note/i), { target: { value: "lot withdrawn" } });
    fireEvent.click(screen.getByRole("button", { name: /zero stock and notify/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(rpc).toHaveBeenLastCalledWith("enqueue_batch_recall_notifications", { _batch_id: "b1", _message_note: "lot withdrawn" });
  });

  it("keeps the confirm button disabled while loading", () => {
    rpc.mockReturnValueOnce(new Promise(() => {}));
    renderDialog();
    expect(screen.getByRole("button", { name: /zero stock and notify/i })).toBeDisabled();
  });
});
