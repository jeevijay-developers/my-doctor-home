import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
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
  city: "Jaipur",
  company: "Acme Pharma",
  status: "pending",
  created_at: "2026-11-01T10:00:00Z",
  ...over,
});

const renderWith = (can: boolean) => {
  mock.current = createTableMock();
  mock.current.tables.mr_profiles = { data: [mrRow()] };
  mock.current.rpcs.review_mr_signup = () => ({ data: null, error: null });
  return render(
    <SuperAdminAccessProvider value={buildSuperAdminAccess(false, { "mr.manage": can })}>
      <SAMrReview />
    </SuperAdminAccessProvider>,
  );
};

describe("SAMrReview", () => {
  beforeEach(() => vi.clearAllMocks());

  // Both the desktop table and the mobile card list are mounted at once (CSS,
  // not jsdom, decides which shows) — the desktop <tr> is always first in
  // the DOM, so scope to it to get a single, unambiguous row.
  const desktopRow = () => screen.getAllByText("Raj Kumar")[0].closest("tr")!;
  const waitForLoaded = () => waitFor(() => expect(screen.getAllByText("Raj Kumar").length).toBeGreaterThan(0));

  it("lists a pending MR with Approve/Reject enabled for a manager", async () => {
    renderWith(true);
    await waitForLoaded();
    expect(within(desktopRow()).getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(within(desktopRow()).getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("disables Approve/Reject for a viewer without mr.manage", async () => {
    renderWith(false);
    await waitForLoaded();
    expect(within(desktopRow()).getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(within(desktopRow()).getByRole("button", { name: "Reject" })).toBeDisabled();
    expect(screen.getByText(/don't have permission/i)).toBeInTheDocument();
  });

  it("approving calls review_mr_signup with the decision and reloads", async () => {
    renderWith(true);
    await waitForLoaded();
    fireEvent.click(within(desktopRow()).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(mock.current.rpc).toHaveBeenCalledWith("review_mr_signup", { _mr_id: "mr-1", _decision: "approve" }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "MR approved" }));
  });

  it("rejecting calls review_mr_signup with reject", async () => {
    renderWith(true);
    await waitForLoaded();
    fireEvent.click(within(desktopRow()).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(mock.current.rpc).toHaveBeenCalledWith("review_mr_signup", { _mr_id: "mr-1", _decision: "reject" }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "MR rejected" }));
  });

  it("shows a reviewed MR with a status badge and no action buttons", async () => {
    mock.current = createTableMock();
    mock.current.tables.mr_profiles = { data: [mrRow({ id: "mr-2", status: "approved" })] };
    render(
      <SuperAdminAccessProvider value={buildSuperAdminAccess(false, { "mr.manage": true })}>
        <SAMrReview />
      </SuperAdminAccessProvider>,
    );
    await waitForLoaded();
    expect(screen.getAllByText("approved").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
