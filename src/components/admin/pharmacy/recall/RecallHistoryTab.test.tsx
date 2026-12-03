import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import RecallHistoryTab from "./RecallHistoryTab";
import { fetchRecallHistory, type RecallHistoryRow } from "@/lib/pharmacy/procurement";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), fetchRecallHistory: vi.fn() }));

const row: RecallHistoryRow = {
  id: "r1", created_at: "2026-12-01T10:00:00Z", item_name: "Amoxicillin", strength: "250mg", batch_number: "AM-7", expiry_date: "2027-01-01",
  supplier_name: "Acme Pharma", reason_code: "not_of_standard_quality", note: "Failed dissolution test", stock_zeroed: 9, sales_count: 4,
  patients_notified: 3, anonymous_sales: 1, unreachable_sales: 0, delivery: { sent: 2, waiting: 1, failed: 0 },
};

describe("RecallHistoryTab", () => {
  beforeEach(() => vi.mocked(fetchRecallHistory).mockReset());

  it("lists recalls with reason, supplier and delivery in words", async () => {
    vi.mocked(fetchRecallHistory).mockResolvedValue({ total: 1, rows: [row] });
    render(<RecallHistoryTab doctorId="doc1" enabled refreshKey={0} />);
    expect((await screen.findAllByText("Amoxicillin 250mg")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Not of standard quality/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Acme Pharma").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Sent 2").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Waiting 1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Failed 0").length).toBeGreaterThan(0);
    expect(fetchRecallHistory).toHaveBeenCalledWith("doc1", 0);
  });

  it("expands the note", async () => {
    vi.mocked(fetchRecallHistory).mockResolvedValue({ total: 1, rows: [row] });
    render(<RecallHistoryTab doctorId="doc1" enabled refreshKey={0} />);
    await screen.findAllByText("Amoxicillin 250mg");
    expect(screen.queryByText(/Failed dissolution test/)).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Show note" })[0]);
    expect(screen.getAllByText(/Failed dissolution test/).length).toBeGreaterThan(0);
  });

  it("shows an empty state", async () => {
    vi.mocked(fetchRecallHistory).mockResolvedValue({ total: 0, rows: [] });
    render(<RecallHistoryTab doctorId="doc1" enabled refreshKey={0} />);
    expect(await screen.findByText("No recalls yet.")).toBeInTheDocument();
  });

  it("shows an error with Retry, and Refresh reloads", async () => {
    vi.mocked(fetchRecallHistory).mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ total: 1, rows: [row] });
    render(<RecallHistoryTab doctorId="doc1" enabled refreshKey={0} />);
    expect(await screen.findByText(/could not load recall history: boom/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect((await screen.findAllByText("Amoxicillin 250mg")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    await vi.waitFor(() => expect(fetchRecallHistory).toHaveBeenCalledTimes(3));
  });
});
