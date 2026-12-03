import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReceiptsTab from "./ReceiptsTab";

const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile }) }));
const fetchGrnPage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), fetchGrnPage }));

const row = (n: number) => ({
  id: `g${n}`, grn_number: `GRN-${n}`, received_date: "2026-12-01", supplier_id: "s1", supplier_name: "MedCo",
  po_number: n === 1 ? "PO-1" : null, supplier_invoice_number: `INV-${n}`, supplier_invoice_date: null, line_count: 2, value: 1000,
});

describe("ReceiptsTab", () => {
  beforeEach(() => {
    fetchGrnPage.mockReset();
    fetchGrnPage.mockResolvedValue({ total: 60, sum_value: 5000, rows: [row(1), row(2)] });
  });

  it("does not fetch while inactive", () => {
    render(<ReceiptsTab active={false} refreshKey={0} />);
    expect(fetchGrnPage).not.toHaveBeenCalled();
  });

  it("lists receipts with a summary", async () => {
    render(<ReceiptsTab active refreshKey={0} />);
    expect((await screen.findAllByText("GRN-1")).length).toBeGreaterThan(0);
    expect(screen.getByTestId("receipts-summary")).toHaveTextContent(/60 receipts/);
    expect(fetchGrnPage).toHaveBeenCalledWith("doc-1", "", "", "", 0);
  });

  it("debounced search is sent to the server and resets to page 1", async () => {
    render(<ReceiptsTab active refreshKey={0} />);
    await screen.findAllByText("GRN-1");
    fireEvent.change(screen.getByLabelText("Search receipts"), { target: { value: "INV-2" } });
    await waitFor(() => expect(fetchGrnPage).toHaveBeenLastCalledWith("doc-1", "INV-2", "", "", 0));
  });

  it("pages forward", async () => {
    render(<ReceiptsTab active refreshKey={0} />);
    await screen.findAllByText("GRN-1");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(fetchGrnPage).toHaveBeenLastCalledWith("doc-1", "", "", "", 1));
  });

  it("refetches when refreshKey changes", async () => {
    const { rerender } = render(<ReceiptsTab active refreshKey={0} />);
    await screen.findAllByText("GRN-1");
    const n = fetchGrnPage.mock.calls.length;
    rerender(<ReceiptsTab active refreshKey={1} />);
    await waitFor(() => expect(fetchGrnPage.mock.calls.length).toBeGreaterThan(n));
  });

  it("shows an error and retries", async () => {
    fetchGrnPage.mockRejectedValueOnce(new Error("boom"));
    render(<ReceiptsTab active refreshKey={0} />);
    expect(await screen.findByText(/Could not load receipts: boom/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry" })); });
    expect((await screen.findAllByText("GRN-1")).length).toBeGreaterThan(0);
  });

  it("shows the empty state", async () => {
    fetchGrnPage.mockResolvedValue({ total: 0, sum_value: 0, rows: [] });
    render(<ReceiptsTab active refreshKey={0} />);
    expect(await screen.findByText("No receipts found.")).toBeInTheDocument();
  });
});
