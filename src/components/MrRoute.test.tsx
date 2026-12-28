import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import MrRoute from "./MrRoute";

const m = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  getSession: vi.fn(),
  from: vi.fn(),
  signOut: vi.fn().mockResolvedValue({ error: null }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { onAuthStateChange: m.onAuthStateChange, getSession: m.getSession, signOut: m.signOut }, from: m.from },
}));

const tree = () => (
  <MemoryRouter initialEntries={["/mr"]}>
    <Routes>
      <Route path="/mr" element={<MrRoute><div>inside dashboard</div></MrRoute>} />
      <Route path="/auth" element={<div>login page</div>} />
      <Route path="/" element={<div>home page</div>} />
    </Routes>
  </MemoryRouter>
);

const setup = (session: unknown, mrRow: { status: string } | null = null) => {
  m.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  m.getSession.mockResolvedValue({ data: { session } });
  m.from.mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: mrRow }) }) }),
  });
  return render(tree());
};

describe("MrRoute", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  it("sends signed-out visitors to login", async () => {
    setup(null);
    await waitFor(() => expect(screen.getByText("login page")).toBeInTheDocument());
  });

  it("redirects a signed-in user with no mr_profiles row home", async () => {
    setup({ user: { id: "u1" } }, null);
    await waitFor(() => expect(screen.getByText("home page")).toBeInTheDocument());
  });

  // MRs are auto-approved now (commit ac188ef removed the review step), so an onboarded 'pending' MR gets the dashboard.
  it("renders the dashboard for a pending MR (auto-approve, no review screen)", async () => {
    setup({ user: { id: "u2" } }, { status: "pending" });
    await waitFor(() => expect(screen.getByText("inside dashboard")).toBeInTheDocument());
  });

  it("shows a suspended screen for a suspended MR", async () => {
    setup({ user: { id: "u3" } }, { status: "suspended" });
    await waitFor(() => expect(screen.getByRole("heading", { name: /suspended/i })).toBeInTheDocument());
  });

  // 'rejected' is a leftover status and now shares the suspended screen; it must never reach the dashboard.
  it("shows the suspended screen for a leftover rejected MR", async () => {
    setup({ user: { id: "u4" } }, { status: "rejected" });
    await waitFor(() => expect(screen.getByRole("heading", { name: /suspended/i })).toBeInTheDocument());
    expect(screen.queryByText("inside dashboard")).not.toBeInTheDocument();
  });

  it("renders the dashboard for an approved MR", async () => {
    setup({ user: { id: "u5" } }, { status: "approved" });
    await waitFor(() => expect(screen.getByText("inside dashboard")).toBeInTheDocument());
  });

  it("fails safe to login if auth never answers within 5s", async () => {
    vi.useFakeTimers();
    m.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
    m.getSession.mockReturnValue(new Promise(() => {}));
    render(tree());
    expect(screen.queryByText("login page")).not.toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.getByText("login page")).toBeInTheDocument();
  });
});
