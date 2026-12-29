import "./__test__/intersectionObserverVisibleStub";
import { continueWithTime, pickTomorrow, timeLabel } from "./__test__/bookingFlow";
// Online-payment states of the booking wizard (test payments, no gateway): the automatic
// order -> approve -> verify flow, approval/verify failures, an order being reused, order-creation
// errors, "paid but not confirmed", and online payments being unavailable.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BookingWidget from "./BookingWidget";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
const h = vi.hoisted(() => ({
  doctor: {} as any,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  refresh: vi.fn(async () => ({})),
  mode: { mode: "mock", isMock: true, isTest: true, unavailable: false } as any,
  approve: vi.fn(),
  ebz: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/contexts/DoctorContext", () => ({ useDoctorData: () => h.doctor }));
vi.mock("@/hooks/usePaymentMode", () => ({ usePaymentMode: () => h.mode }));
vi.mock("@/lib/testPayment", () => ({ approveTestPayment: (...a: unknown[]) => h.approve(...a) }));
vi.mock("@/lib/payments/easebuzzCheckout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payments/easebuzzCheckout")>()),
  openEasebuzzCheckout: (...a: unknown[]) => h.ebz(...a),
}));
vi.mock("@/hooks/useSlotAvailability", () => ({
  useSlotAvailability: () => ({ counts: {}, isFull: () => false, bookedIn: () => 0, refresh: h.refresh }),
}));
vi.mock("sonner", () => ({ toast: { error: h.toastError, success: h.toastSuccess, info: h.toastInfo } }));
vi.mock("./motion/useSplitReveal", () => ({ useSplitReveal: () => {} }));
vi.mock("./motion/scroll", () => ({ dsScrollTo: vi.fn(), dsScrollToTop: vi.fn() }));
vi.mock("./AppointmentSlip", () => ({ default: () => null }));
vi.mock("./PaymentSlip", () => ({ default: () => null }));
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: vi.fn() }));

const allDaysOpen = Array.from({ length: 7 }, (_, d) => ({
  day_of_week: d, is_open: true, start_time: "09:00", end_time: "12:00", start_time_2: null, end_time_2: null,
}));

const ORDER = { payment_id: "pay-1", order_id: "order_1", amount: 75000, currency: "INR" };
const RESPONSE = { razorpay_order_id: "order_1", razorpay_payment_id: "pay_rzp_1", razorpay_signature: "sig" };
const VERIFIED = {
  ok: true,
  appointment: { id: "appt-1", token_number: "TOK1234", created_at: "2026-11-02T10:00:00Z" },
  payment: { amount: 750 },
};

const invokeBy = (handlers: Record<string, () => unknown>) =>
  mock.current.invoke.mockImplementation(async (fn: string) => (handlers[fn] ? handlers[fn]() : { data: null, error: null }));

async function fillDetails() {
  await pickTomorrow();
  await screen.findByRole("heading", { name: "Select Time Slot" });
  await waitFor(() => expect(timeLabel()).toBe("09:00 AM"));
  continueWithTime();
  await screen.findByLabelText(/^Full name/);
  fireEvent.change(screen.getByLabelText(/^Full name/), { target: { value: "Ravi Kumar" } });
  fireEvent.change(screen.getByLabelText(/^Mobile number/), { target: { value: "9876500001" } });
  fireEvent.change(screen.getByLabelText(/^Age/), { target: { value: "40" } });
  fireEvent.change(screen.getByLabelText(/^Gender/), { target: { value: "male" } });
  fireEvent.change(screen.getByLabelText(/^Reason for visit/), { target: { value: "Headache for three days" } });
}
async function gotoReview() {
  await fillDetails();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: /Review Booking Summary/ });
}
const payNow = () => fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
const orderCalls = () => mock.current.invoke.mock.calls.filter((c: any[]) => c[0] === "create-payment-order");
const verifyCalls = () => mock.current.invoke.mock.calls.filter((c: any[]) => c[0] === "verify-payment");

const approved = () => ({ ok: true, response: RESPONSE });
const baseDoctor = () => ({
  profile: { id: "doc-1", full_name: "Asha Rao", consultation_fee: 750, slug: "asha" },
  services: [],
  settings: { booking_advance_days: 7, slot_duration_minutes: 30, require_payment: true },
  workingHours: allDaysOpen,
  isPremium: false,
  hasFeature: () => false,
});

describe("BookingWidget online payment (test payments)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mode = { mode: "mock", isMock: true, isTest: true, unavailable: false };
    h.approve.mockImplementation(async () => approved());
    h.doctor = baseDoctor();
    mock.current = createTableMock();
    invokeBy({
      "create-payment-order": () => ({ data: ORDER, error: null }),
      "verify-payment": () => ({ data: VERIFIED, error: null }),
    });
  });

  it("Pay Now approves automatically (order -> approve -> verify -> confirmed) with no modal or extra click", async () => {
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText("Booking Successful!")).toBeInTheDocument();
    expect(orderCalls()).toHaveLength(1);
    expect(h.approve).toHaveBeenCalledWith("pay-1");
    expect(verifyCalls()).toHaveLength(1);
    expect(verifyCalls()[0][1].body).toEqual({
      payment_id: "pay-1", order_id: "order_1", razorpay_order_id: "order_1", razorpay_payment_id: "pay_rzp_1", razorpay_signature: "sig",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(h.toastSuccess).toHaveBeenCalled();
    // No appointment is written client-side: only verify-payment creates it.
    expect(mock.current.opsOf("appointments").filter((q: any) => q.ops.some((o: any[]) => o[0] === "insert"))).toHaveLength(0);
  });

  it("shows the Test Mode badge on the review step", async () => {
    render(<BookingWidget />);
    await gotoReview();
    expect(screen.getByText(/test mode/i)).toBeInTheDocument();
  });

  it("a single-doctor clinic's order body carries no practitioner_id", async () => {
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    await waitFor(() => expect(orderCalls()).toHaveLength(1));
    expect(orderCalls()[0][1].body).not.toHaveProperty("practitioner_id");
  });

  it("an approval failure shows the failure screen, never verifies, and Retry Payment reuses the order", async () => {
    h.approve.mockImplementationOnce(async () => ({ ok: false, message: "The test payment could not be approved. Please try again." }));
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText("The test payment could not be approved. Please try again.")).toBeInTheDocument();
    expect(screen.getByText(/you were not charged/i)).toBeInTheDocument();
    expect(verifyCalls()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Retry Payment" }));
    expect(await screen.findByText("Booking Successful!")).toBeInTheDocument();
    expect(orderCalls()).toHaveLength(1);
    expect(verifyCalls()).toHaveLength(1);
  });

  it("paid but verification fails: warns not to pay again and offers 'Check payment status' (no retry)", async () => {
    invokeBy({
      "create-payment-order": () => ({ data: ORDER, error: null }),
      "verify-payment": () => ({ data: null, error: { context: { status: 500, json: async () => ({ error: "boom" }) } } }),
    });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText(/do NOT pay again/i)).toBeInTheDocument();
    expect(screen.getByText(/pay_rzp_1/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry Payment" })).not.toBeInTheDocument();

    // Server recovers: re-checking confirms the booking with the SAME payment ids, no new order.
    invokeBy({ "verify-payment": () => ({ data: VERIFIED, error: null }) });
    fireEvent.click(screen.getByRole("button", { name: "Check payment status" }));
    expect(await screen.findByText("Booking Successful!")).toBeInTheDocument();
    expect(orderCalls()).toHaveLength(1);
    expect(h.approve).toHaveBeenCalledTimes(1);
  });

  it("order creation failure shows a toast and stays on review (nothing approved)", async () => {
    invokeBy({ "create-payment-order": () => ({ data: null, error: { context: { status: 500, json: async () => ({ error: "nope" }) } } }) });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    await waitFor(() => expect(h.toastError).toHaveBeenCalled());
    expect(h.approve).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pay Now" })).not.toBeDisabled();
  });

  it("SLOT_FULL from order creation sends the patient back to pick another time", async () => {
    invokeBy({ "create-payment-order": () => ({ data: null, error: { context: { status: 409, json: async () => ({ error: "SLOT_FULL" }) } } }) });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByRole("heading", { name: "Select Time Slot" })).toBeInTheDocument();
    expect(h.toastError).toHaveBeenCalledWith(expect.stringMatching(/just booked/i));
    expect(h.approve).not.toHaveBeenCalled();
  });

  it("a PAYMENTS_UNAVAILABLE answer returns to the details step with pay-at-clinic offered", async () => {
    invokeBy({
      "create-payment-order": () => ({
        data: null,
        error: { context: { status: 503, json: async () => ({ error: "Online payments are not available right now.", code: "PAYMENTS_UNAVAILABLE" }) } },
      }),
    });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText(/Online payment is not available right now/)).toBeInTheDocument();
    expect(h.approve).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Pay Now" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Confirm booking/ })).toBeInTheDocument();
  });
});

describe("BookingWidget when online payments are unavailable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mode = { mode: "unavailable", isMock: false, unavailable: true };
    h.doctor = baseDoctor();
    mock.current = createTableMock();
    invokeBy({});
  });

  it("offers no online payment: a message is shown and booking to pay at the clinic is available", async () => {
    render(<BookingWidget />);
    await fillDetails();
    expect(screen.getByText(/Online payment is not available right now/)).toBeInTheDocument();
    expect(screen.queryByText(/test mode/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirm booking/ })).not.toBeDisabled();
    expect(orderCalls()).toHaveLength(0);
  });
});

describe("BookingWidget paid booking refused after payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mode = { mode: "mock", isMock: true, isTest: true, unavailable: false };
    h.approve.mockImplementation(async () => approved());
    h.doctor = baseDoctor();
    mock.current = createTableMock();
  });

  const REFUND_TEXT = /Payment received but your booking could not be confirmed\. Reference: pay_rzp_1\. The clinic will contact you to refund or rebook/;

  it.each([
    ["an error response", () => ({ data: null, error: { context: { status: 409, json: async () => ({ error: "DOCTOR_UNAVAILABLE", refund_pending: true, payment_id: "pay_rzp_1" }) } } })],
    ["a plain response", () => ({ data: { ok: false, error: "DOCTOR_UNAVAILABLE", refund_pending: true, payment_id: "pay_rzp_1" }, error: null })],
  ])("refund_pending (%s) tells the patient the clinic will refund or rebook, with no retry", async (_label, verify) => {
    invokeBy({
      "create-payment-order": () => ({ data: ORDER, error: null }),
      "verify-payment": verify,
    });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText(REFUND_TEXT)).toBeInTheDocument();
    expect(screen.getByText(/please do not pay again/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check payment status" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry Payment" })).not.toBeInTheDocument();
  });
});

describe("BookingWidget online payment (Easebuzz)", () => {
  const CHECKOUT = { provider: "easebuzz", key: "KEY", env: "test", access_key: "acc_1" };
  const EBZ_ORDER = { payment_id: "pay-2", order_id: "DYBAAAAAAAAAAAAAAAAAAAA", amount: 75000, currency: "INR", mode: "easebuzz", checkout: CHECKOUT };
  const EBZ_RESPONSE = { razorpay_order_id: EBZ_ORDER.order_id, razorpay_payment_id: "E123", razorpay_signature: "h" };

  beforeEach(() => {
    vi.clearAllMocks();
    h.mode = { mode: "easebuzz", isMock: false, isEasebuzz: true, gatewayEnv: "test", isTest: true, unavailable: false };
    h.doctor = baseDoctor();
    mock.current = createTableMock();
    h.ebz.mockImplementation(async () => ({ ok: true, response: EBZ_RESPONSE }));
  });

  it("opens the Easebuzz checkout (never the test approval) and confirms through verify-payment", async () => {
    invokeBy({
      "create-payment-order": () => ({ data: EBZ_ORDER, error: null }),
      "verify-payment": () => ({ data: VERIFIED, error: null }),
    });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText("Booking Successful!")).toBeInTheDocument();
    expect(orderCalls()[0][1].body.return_url).toMatch(/^http/);
    expect(h.ebz).toHaveBeenCalledWith(EBZ_ORDER.order_id, CHECKOUT);
    expect(h.approve).not.toHaveBeenCalled();
    expect(verifyCalls()[0][1].body).toMatchObject({ payment_id: "pay-2", order_id: EBZ_ORDER.order_id });
  });

  it("a cancelled checkout shows the failure screen without verifying, and Retry starts a fresh order", async () => {
    h.ebz.mockImplementationOnce(async () => ({ ok: false, cancelled: true, message: "Payment cancelled. No money was taken." }));
    invokeBy({
      "create-payment-order": () => ({ data: EBZ_ORDER, error: null }),
      "verify-payment": () => ({ data: VERIFIED, error: null }),
    });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText("Payment cancelled. No money was taken.")).toBeInTheDocument();
    expect(verifyCalls()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Retry Payment" }));
    expect(await screen.findByText("Booking Successful!")).toBeInTheDocument();
    expect(orderCalls()).toHaveLength(2);
  });

  it("a payment Easebuzz reports as failed offers a clean retry, not 'may have gone through'", async () => {
    invokeBy({
      "create-payment-order": () => ({ data: EBZ_ORDER, error: null }),
      "verify-payment": () => ({
        data: null,
        error: { context: { status: 402, json: async () => ({ ok: false, code: "PAYMENT_FAILED", error: "The payment did not go through. No money was taken; please try again." }) } },
      }),
    });
    render(<BookingWidget />);
    await gotoReview();
    payNow();
    expect(await screen.findByText(/The payment did not go through/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry Payment" })).toBeInTheDocument();
    expect(screen.queryByText(/may have gone through/i)).not.toBeInTheDocument();
  });
});
