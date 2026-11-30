import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProtectedRoute from "./ProtectedRoute";

const { onAuthStateChangeMock, getSessionMock, fromMock } = vi.hoisted(() => ({
  onAuthStateChangeMock: vi.fn(),
  getSessionMock: vi.fn(),
  fromMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: onAuthStateChangeMock,
      getSession: getSessionMock,
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "doctor-123" } } }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: fromMock,
    rpc: vi.fn(),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: { mode: "mock" } }),
    },
  },
}));

vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { plan_tier: "free", plan_status: "expired", custom_plan_price: null } }) }));
vi.mock("@/hooks/useCustomPlan", () => ({ useCustomPlan: () => ({ customPlan: null }) }));
vi.mock("@/hooks/usePlanPrices", () => ({
  usePlanPrices: () => ({ proPrice: 1799, premiumPrice: 4299, loading: false }),
  planPricesToRecord: (p: { proPrice: number; premiumPrice: number }) => ({ free: 0, pro: p.proPrice, premium: p.premiumPrice }),
}));
vi.mock("@/hooks/usePlatformSettings", () => ({ usePlatformSettings: () => ({ settings: { basic_appointment_cap: 150 }, loading: false }) }));
vi.mock("@/components/admin/UpgradeCheckoutDialog", () => ({
  default: ({ targetTier, trigger }: { targetTier: string; trigger: React.ReactNode }) => <div data-testid={"checkout-" + targetTier}>{trigger}</div>,
}));

const blockedAs = (profile: Record<string, unknown>) => {
  const session = { user: { id: "doctor-123" } };
  onAuthStateChangeMock.mockImplementation((cb) => {
    cb("SIGNED_IN", session);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  getSessionMock.mockResolvedValue({ data: { session } });
  fromMock.mockReturnValue({
    select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: vi.fn().mockResolvedValue({ data: profile }) }) }),
  });
  render(<MemoryRouter><ProtectedRoute><div>Dashboard content</div></ProtectedRoute></MemoryRouter>);
};

describe("ProtectedRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("a suspended account is told to contact support and is offered no payment (checkout refuses suspended accounts)", async () => {
    blockedAs({ plan_status: "cancelled", trial_end: null });
    await waitFor(() => expect(screen.getByRole("heading", { name: /Account suspended/i })).toBeInTheDocument());
    expect(screen.getByRole("link", { name: /Contact support/i })).toHaveAttribute("href", expect.stringContaining("mailto:support@doctylia.com"));
    expect(screen.queryByRole("button", { name: /Reactivate|Renew|Subscribe/i })).not.toBeInTheDocument();
  });

  it("an ended trial explains what happened, keeps data, shows real prices and opens checkout for either tier", async () => {
    blockedAs({ plan_status: "expired", trial_end: "2020-01-01T00:00:00Z", plan_end: null });
    await waitFor(() => expect(screen.getByRole("heading", { name: /Your free trial has ended/i })).toBeInTheDocument());
    expect(screen.getByText(/Nothing has been deleted/i)).toBeInTheDocument();
    expect(screen.getByText("₹1,799")).toBeInTheDocument();
    expect(screen.getByText("₹4,299")).toBeInTheDocument();
    expect(screen.getByText("Up to 150 appointments/month")).toBeInTheDocument();
    expect(within(screen.getByTestId("checkout-pro")).getByRole("button", { name: /Subscribe to Pro/i })).toBeInTheDocument();
    expect(within(screen.getByTestId("checkout-premium")).getByRole("button", { name: /Subscribe to Premium/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /contact page/i })).toBeInTheDocument();
  });

  it("an expired paid plan says Renew and gives the payment window for both tiers", async () => {
    blockedAs({ plan_status: "expired", trial_end: null, plan_end: "2020-01-01T00:00:00Z" });
    await waitFor(() => expect(screen.getByRole("heading", { name: /Your plan has expired/i })).toBeInTheDocument());
    expect(within(screen.getByTestId("checkout-pro")).getByRole("button", { name: /Renew Pro/i })).toBeInTheDocument();
    expect(within(screen.getByTestId("checkout-premium")).getByRole("button", { name: /Renew Premium/i })).toBeInTheDocument();
  });
});
