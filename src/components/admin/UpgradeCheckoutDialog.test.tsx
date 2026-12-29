import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import UpgradeCheckoutDialog from "./UpgradeCheckoutDialog";

vi.mock("@/hooks/useCustomPlan", () => ({
  useCustomPlan: () => ({ customPlan: null, requests: [], pendingRequest: null, latestDecided: null, loading: false, refetch: () => {} }),
}));
const { invokeMock, practState, toastError, modeState } = vi.hoisted(() => ({
  toastError: vi.fn(),
  modeState: { value: { mode: "mock", isMock: true, isTest: true, unavailable: false } as { mode: string; isMock: boolean; isTest?: boolean; unavailable: boolean } },
  invokeMock: vi.fn(),
  practState: { value: { active: [] as unknown[], access: null as null | Record<string, unknown> } as { active: unknown[]; access: null | Record<string, unknown>; isMulti?: boolean; loading?: boolean } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: toastError } }));
vi.mock("@/hooks/usePractitioners", () => ({ usePractitioners: () => practState.value }));

vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { plan_tier: "pro", plan_status: "active" }, loading: false }),
}));
vi.mock("@/hooks/usePlanAccess", () => ({
  usePlanAccess: () => ({ isPremium: false, appointmentsCap: 100, appointmentsUsed: 0, nearCap: false, loading: false }),
}));
vi.mock("@/hooks/usePaymentMode", () => ({
  usePaymentMode: () => modeState.value,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: invokeMock } },
}));

describe("UpgradeCheckoutDialog", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    practState.value = { active: [], access: null, isMulti: false, loading: false };
    toastError.mockReset();
    modeState.value = { mode: "mock", isMock: true, isTest: true, unavailable: false };
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on trigger click and shows the target tier's price and features", () => {
    render(<UpgradeCheckoutDialog targetTier="premium" trigger={<button>Request Upgrade</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Request Upgrade" }));
    expect(screen.getByText(/video consultations/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pay .*3,?999.* upgrade/i })).toBeInTheDocument();
  });

  const approve = () => (fn: string) => {
    if (fn === "create-plan-upgrade-order") {
      return Promise.resolve({ data: { order_id: "order_mock_1", amount: 399900, currency: "INR", payment_id: "pay-row-1" }, error: null });
    }
    if (fn === "mock-simulate-payment") {
      return Promise.resolve({ data: { razorpay_order_id: "order_mock_1", razorpay_payment_id: "pay_mock_1", razorpay_signature: "sig_mock_1" }, error: null });
    }
    if (fn === "verify-plan-upgrade-payment") {
      return Promise.resolve({ data: { ok: true, plan_tier: "premium" }, error: null });
    }
    return Promise.resolve({ data: null, error: new Error("unexpected function " + fn) });
  };
  const openAndPay = () => {
    render(<UpgradeCheckoutDialog targetTier="premium" trigger={<button>Request Upgrade</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Request Upgrade" }));
    fireEvent.click(screen.getByRole("button", { name: /pay .* upgrade/i }));
  };

  it("orders, approves the test payment and verifies automatically (no modal), then reloads", async () => {
    const reloadSpy = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload: reloadSpy });
    invokeMock.mockImplementation(approve());
    openAndPay();

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create-plan-upgrade-order", { body: { target_tier: "premium", return_url: expect.any(String) } }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("mock-simulate-payment", { body: { payment_id: "pay-row-1", result: "success" } }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("verify-plan-upgrade-payment", {
      body: { payment_id: "pay-row-1", order_id: "order_mock_1", razorpay_order_id: "order_mock_1", razorpay_payment_id: "pay_mock_1", razorpay_signature: "sig_mock_1" },
    }));
    expect(screen.queryByText(/mock payment gateway/i)).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(1000);
    await waitFor(() => expect(reloadSpy).toHaveBeenCalled());
    vi.unstubAllGlobals();
  });

  it("offers annual billing at the annual price and orders it as annual", async () => {
    invokeMock.mockImplementation(approve());
    render(<UpgradeCheckoutDialog targetTier="premium" trigger={<button>Request Upgrade</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Request Upgrade" }));
    expect(screen.getByRole("radio", { name: /monthly/i })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /annual/i }));
    expect(screen.getByRole("radio", { name: /annual/i })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/pay ₹25,000 for one year/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pay ₹25,000 & upgrade/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create-plan-upgrade-order", { body: { target_tier: "premium", billing_period: "annual", return_url: expect.any(String) } }));
  });

  it("shows the Test mode badge while test payments are on", () => {
    render(<UpgradeCheckoutDialog targetTier="premium" trigger={<button>Request Upgrade</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Request Upgrade" }));
    expect(screen.getByText(/test/i, { selector: "span,div" })).toBeInTheDocument();
  });

  it("does not verify when the test payment cannot be approved", async () => {
    invokeMock.mockImplementation((fn: string) => fn === "mock-simulate-payment" ? Promise.resolve({ data: null, error: new Error("boom") }) : approve()(fn));
    openAndPay();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/could not be approved/i)));
    expect(invokeMock.mock.calls.some((c) => c[0] === "verify-plan-upgrade-payment")).toBe(false);
    expect(screen.getByRole("button", { name: /pay .* upgrade/i })).toBeEnabled();
  });

  it("shows the server's reason and keeps the dialog usable when verification fails", async () => {
    invokeMock.mockImplementation((fn: string) => fn === "verify-plan-upgrade-payment"
      ? Promise.resolve({ data: null, error: Object.assign(new Error("x"), { context: { json: async () => ({ error: "Signature mismatch" }) } }) })
      : approve()(fn));
    openAndPay();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Signature mismatch"));
    expect(screen.getByRole("button", { name: /pay .* upgrade/i })).toBeEnabled();
  });

  it("disables Pay with a contact-support message when payments are unavailable", () => {
    modeState.value = { mode: "unavailable", isMock: false, unavailable: true };
    render(<UpgradeCheckoutDialog targetTier="premium" trigger={<button>Request Upgrade</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Request Upgrade" }));
    expect(screen.getByRole("button", { name: /pay .* upgrade/i })).toBeDisabled();
    expect(screen.getByText(/online payments are not available right now/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /contact support/i })).toHaveAttribute("href", "/contact");
  });

  it("switches to the unavailable state when the order answers PAYMENTS_UNAVAILABLE", async () => {
    invokeMock.mockResolvedValue({ data: null, error: Object.assign(new Error("x"), { context: { json: async () => ({ error: "Online payments are not available right now.", code: "PAYMENTS_UNAVAILABLE" }) } }) });
    openAndPay();
    expect(await screen.findByRole("link", { name: /contact support/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pay .* upgrade/i })).toBeDisabled();
  });

  describe("no doctor seats (multiple doctors is included in Premium)", () => {
    const open = () => {
      render(<UpgradeCheckoutDialog targetTier="premium" trigger={<button>Request Upgrade</button>} />);
      fireEvent.click(screen.getByRole("button", { name: "Request Upgrade" }));
    };

    it("lists multiple doctors as included in Premium and has no seat or extra-doctor controls", () => {
      open();
      expect(screen.getByText(/multiple doctors in one clinic, no extra cost/i)).toBeInTheDocument();
      expect(screen.queryByText(/extra doctors/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /more extra doctors|fewer extra doctors/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/seat/i)).not.toBeInTheDocument();
    });

    it("is never gated on the doctors' access, even for a multi-doctor clinic still loading", () => {
      practState.value = { active: [{}, {}], access: null, isMulti: true, loading: true };
      open();
      expect(screen.getByRole("button", { name: /pay .*3,?999.* upgrade/i })).toBeEnabled();
    });

    it("orders the plan with only the target tier, whatever the clinic's doctors", async () => {
      practState.value = { active: [{}, {}], access: { seat_limit: 15, seats_used: 2 }, isMulti: true, loading: false };
      invokeMock.mockResolvedValue({ data: null, error: new Error("stop") });
      open();
      fireEvent.click(screen.getByRole("button", { name: /pay .* upgrade/i }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create-plan-upgrade-order", { body: { target_tier: "premium", return_url: expect.any(String) } }));
    });
  });
});
