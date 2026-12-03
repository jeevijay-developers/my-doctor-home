import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import OrdersTab from "./OrdersTab";

const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: stableProfile }) }));
const fetchPoPage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), fetchPoPage }));

const row = (o = {}) => ({
  id: "po1", po_number: "PO-1", status: "sent", order_date: "2026-12-01", expected_date: "2026-12-05", supplier_id: "s1", supplier_name: "Acme",
  is_overdue: false, line_count: 2, ordered_value: 1500, ordered_qty: 50, received_qty: 12, ...o,
});
const page = (rows = [row()], o = {}) => ({
  total: rows.length, open_value: 900, rows,
  counts: { all: 5, open: 3, draft: 1, sent: 2, partially_received: 1, received: 1, cancelled: 0, overdue: 1 }, ...o,
});
const suppliers = [{ id: "s1", name: "Acme" }] as never;
const setup = (onOpen = vi.fn()) => {
  render(<OrdersTab active refreshKey={0} suppliers={suppliers} onOpen={onOpen} />);
  return onOpen;
};

beforeEach(() => fetchPoPage.mockReset().mockResolvedValue(page()));

describe("OrdersTab", () => {
  it("shows summary, chips with counts, progress words and opens a row", async () => {
    const onOpen = setup();
    expect((await screen.findAllByText("PO-1")).length).toBeGreaterThan(0);
    expect(screen.getByTestId("po-summary")).toHaveTextContent("3");
    expect(screen.getByTestId("po-summary")).toHaveTextContent("900.00");
    expect(screen.getByRole("button", { name: "Part received (1)" })).toBeInTheDocument();
    expect(screen.getAllByText("12 of 50 received").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByText("PO-1")[0]);
    expect(onOpen).toHaveBeenCalledWith("po1");
  });

  it("flags overdue orders", async () => {
    fetchPoPage.mockResolvedValue(page([row({ is_overdue: true })]));
    setup();
    expect((await screen.findAllByText("Overdue")).length).toBeGreaterThan(0);
  });

  it("filters by status chip (page resets) and debounces search", async () => {
    setup();
    await screen.findAllByText("PO-1");
    fireEvent.click(screen.getByRole("button", { name: /^Draft/ }));
    await waitFor(() => expect(fetchPoPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ status: "draft" }), 0));
    const before = fetchPoPage.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Search purchase orders"), { target: { value: "dolo" } });
    expect(fetchPoPage.mock.calls.length).toBe(before);
    await waitFor(() => expect(fetchPoPage).toHaveBeenLastCalledWith("doc-1", expect.objectContaining({ search: "dolo", status: "draft" }), 0));
  });

  it("shows an empty state and an error with retry", async () => {
    fetchPoPage.mockResolvedValueOnce(page([], { total: 0 }));
    setup();
    expect(await screen.findByText("No purchase orders yet.")).toBeInTheDocument();
  });

  it("retries after an error", async () => {
    fetchPoPage.mockRejectedValueOnce(new Error("boom"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect((await screen.findAllByText("PO-1")).length).toBeGreaterThan(0);
  });

  it("ignores a slow stale response", async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    fetchPoPage.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
    setup();
    fetchPoPage.mockResolvedValueOnce(page([row({ id: "po2", po_number: "PO-2" })]));
    fireEvent.click(screen.getByRole("button", { name: /^Draft/ }));
    await screen.findAllByText("PO-2");
    resolveFirst(page([row({ po_number: "PO-OLD" })]));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("PO-OLD")).not.toBeInTheDocument();
  });
});
