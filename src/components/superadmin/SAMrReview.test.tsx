import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SAMrReview from "./SAMrReview";
import { SuperAdminAccessProvider, buildSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

const mrRow = (over: Record<string, unknown> = {}) => ({
  id: "mr-1",
  full_name: "Raj Kumar",
  phone: "+919876543210",
  state: "Rajasthan",
  city: "Jaipur",
  company: "Acme Pharma",
  email: null,
  mr_code: "MR-RAJ1",
  status: "approved",
  payout_verified: false,
  created_at: "2026-11-01T10:00:00Z",
  ...over,
});

// MRs are auto-approved now (commit ac188ef): the old Approve/Reject review was replaced by
// Suspend / Reactivate (set_mr_status) plus Delete, so these tests cover that flow.
const renderWith = (can: boolean, row: Record<string, unknown> = {}) => {
  mock.current = createTableMock();
  mock.current.tables.mr_profiles = { data: [mrRow(row)] };
  mock.current.rpcs.set_mr_status = () => ({ data: null, error: null });
  mock.current.rpcs.admin_mr_summary = () => ({ data: [], error: null });
  return render(
    // Names link to /superadmin/mr-program/:id, so a router is required.
    <MemoryRouter>
      <SuperAdminAccessProvider value={buildSuperAdminAccess(false, { "mr.manage": can })}>
        <SAMrReview />
      </SuperAdminAccessProvider>
    </MemoryRouter>,
  );
};

describe("SAMrReview", () => {
  beforeEach(() => vi.clearAllMocks());

  // Both the desktop table and the mobile card list are mounted at once (CSS,
  // not jsdom, decides which shows) — the desktop <tr> is always first in
  // the DOM, so scope to it to get a single, unambiguous row.
  const desktopRow = () => screen.getAllByText("Raj Kumar")[0].closest("tr")!;
  const waitForLoaded = () => waitFor(() => expect(screen.getAllByText("Raj Kumar").length).toBeGreaterThan(0));
  const mrLoads = () => mock.current.opsOf("mr_profiles").length;

  it("lists an active MR with Suspend and Delete enabled for a manager", async () => {
    renderWith(true);
    await waitForLoaded();
    expect(within(desktopRow()).getByRole("button", { name: "Suspend" })).toBeEnabled();
    expect(within(desktopRow()).getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("disables Suspend and hides Delete for a viewer without mr.manage", async () => {
    renderWith(false);
    await waitForLoaded();
    expect(within(desktopRow()).getByRole("button", { name: "Suspend" })).toBeDisabled();
    expect(within(desktopRow()).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.getByText(/don't have permission/i)).toBeInTheDocument();
  });

  it("suspending calls set_mr_status with 'suspended' and reloads", async () => {
    renderWith(true);
    await waitForLoaded();
    const before = mrLoads();
    fireEvent.click(within(desktopRow()).getByRole("button", { name: "Suspend" }));
    await waitFor(() => expect(mock.current.rpc).toHaveBeenCalledWith("set_mr_status", { _mr_id: "mr-1", _status: "suspended" }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "MR suspended" }));
    await waitFor(() => expect(mrLoads()).toBeGreaterThan(before));
  });

  it("reactivating a suspended MR calls set_mr_status with 'approved'", async () => {
    renderWith(true, { status: "suspended" });
    await waitForLoaded();
    fireEvent.click(within(desktopRow()).getByRole("button", { name: "Reactivate" }));
    await waitFor(() => expect(mock.current.rpc).toHaveBeenCalledWith("set_mr_status", { _mr_id: "mr-1", _status: "approved" }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "MR reactivated" }));
  });

  it("shows a leftover pending MR with its status badge and no Suspend/Reactivate", async () => {
    renderWith(true, { id: "mr-2", status: "pending" });
    await waitForLoaded();
    expect(within(desktopRow()).getByText("pending")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suspend" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reactivate" })).not.toBeInTheDocument();
  });
});
