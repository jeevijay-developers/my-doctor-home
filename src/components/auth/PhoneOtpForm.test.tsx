import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import PhoneOtpForm from "./PhoneOtpForm";
import { otpService } from "@/lib/auth/otp/otpService";
import { MockOtpService } from "@/lib/auth/otp/mockOtpService";

function renderForm(ui: ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

function agreeToPolicies() {
  fireEvent.click(screen.getByRole("checkbox", { name: /terms of service/i }));
}

const mrState = vi.hoisted(() => ({
  existingProfile: null as { id: string } | null,
  existingMr: null as { id: string } | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithOtp: vi.fn(),
      verifyOtp: vi.fn(),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      signInWithPassword: vi.fn().mockResolvedValue({ data: { session: null }, error: new Error("Not found") }),
      signUp: vi.fn().mockResolvedValue({ data: { session: { user: { id: "dev-user" } } }, error: null }),
    },
    // MR signup asks check-phone-registration before sending the OTP; default: the number is free.
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: { allowed: true }, error: null }),
    },
    from: vi.fn((table: string) => {
      const data = table === "profiles" ? mrState.existingProfile : table === "mr_profiles" ? mrState.existingMr : null;
      const chain: any = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data, error: null }) };
      return chain;
    }),
  },
}));

// jsdom has no scrollIntoView; the form scrolls to the first invalid signup field.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
});

describe("PhoneOtpForm - phone entry step", () => {
  const onAuthenticated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mrState.existingProfile = null;
    mrState.existingMr = null;
    if (otpService instanceof MockOtpService) {
      otpService.clearChallenges();
    }
  });

  it("sends account_type 'mr' with only name and phone when MR is selected", async () => {
    const send = vi.spyOn(otpService, "sendOtp").mockResolvedValueOnce({ success: true });
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);

    fireEvent.click(screen.getByRole("radio", { name: /medical representative/i }));
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Raj Kumar" } });
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: "+919876543299" } });
    agreeToPolicies();
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const payload = send.mock.calls[0][0];
    expect(payload).toEqual({ phone: "+919876543299", mode: "signup", fullName: "Raj Kumar", accountType: "mr" });
    for (const key of ["state", "city", "company", "email"]) expect(payload).not.toHaveProperty(key);
  });

  it("does not send city/company when Doctor is selected", async () => {
    const send = vi.spyOn(otpService, "sendOtp").mockResolvedValueOnce({ success: true });
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);

    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Dr. Rahul Sharma" } });
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: "+919876543298" } });
    agreeToPolicies();
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const payload = send.mock.calls[0][0];
    expect(payload).toEqual({ phone: "+919876543298", mode: "signup", fullName: "Dr. Rahul Sharma", accountType: "doctor" });
    for (const key of ["city", "company"]) expect(payload).not.toHaveProperty(key);
  });

  it("defaults to Doctor, unchanged existing fields, no MR-only fields shown", () => {
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);
    expect(screen.getByRole("radio", { name: /^doctor\b/i })).toBeChecked();
    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^city$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/company/i)).not.toBeInTheDocument();
  });

  it("selecting MR does not show State, City, Company or Email fields", () => {
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);
    fireEvent.click(screen.getByRole("radio", { name: /medical representative/i }));
    expect(screen.queryByLabelText(/^state$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^city$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/company/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^email$/i)).not.toBeInTheDocument();
  });

  // Send OTP is no longer disabled (per-field validation, commit ac188ef): it stays clickable and reports
  // the missing agreement inline instead, and no OTP goes out until the terms are accepted.
  it("does not send OTP until the terms checkbox is checked, and says why", async () => {
    const send = vi.spyOn(otpService, "sendOtp").mockResolvedValueOnce({ success: true });
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Dr. Rahul Sharma" } });
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: "+919876543297" } });
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));

    expect(await screen.findByText(/please agree to the terms of service/i)).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();

    agreeToPolicies();
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("does not show a terms checkbox on login", () => {
    renderForm(<PhoneOtpForm mode="login" onAuthenticated={onAuthenticated} />);
    expect(screen.queryByRole("checkbox", { name: /terms of service/i })).not.toBeInTheDocument();
  });

  it("shows a validation error and does not send OTP for an invalid phone number", async () => {
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Dr. Rahul Sharma" } });
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: "123" } });
    agreeToPolicies();
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));

    expect(await screen.findByText(/enter a valid phone number/i)).toBeInTheDocument();
  });

  it("sends OTP and moves to OTP step for a valid phone number", async () => {
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);

    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Dr. Rahul Sharma" } });
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: "+919876543210" } });
    agreeToPolicies();
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));

    expect(await screen.findByLabelText(/6-digit code/i)).toBeInTheDocument();
  });
});

describe("PhoneOtpForm - OTP entry step", () => {
  const onAuthenticated = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    mrState.existingProfile = null;
    mrState.existingMr = null;
    if (otpService instanceof MockOtpService) {
      otpService.clearChallenges();
    }
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function getToOtpStep(phoneNum = "+919876543210") {
    renderForm(<PhoneOtpForm mode="login" onAuthenticated={onAuthenticated} />);
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: phoneNum } });
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));
    await screen.findByLabelText(/6-digit code/i);
  }

  async function getToOtpStepAsSignup(accountType: "doctor" | "mr", phoneNum: string) {
    renderForm(<PhoneOtpForm mode="signup" onAuthenticated={onAuthenticated} />);
    if (accountType === "mr") fireEvent.click(screen.getByRole("radio", { name: /medical representative/i }));
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: "Someone" } });
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: phoneNum } });
    agreeToPolicies();
    fireEvent.click(screen.getByRole("button", { name: /send otp/i }));
    await screen.findByLabelText(/6-digit code/i);
  }

  it("verifies the code and calls onAuthenticated with returned session", async () => {
    const fakeSession = { user: { id: "user-1" } } as unknown as Session;
    vi.spyOn(otpService, "verifyOtp").mockResolvedValueOnce({
      success: true,
      session: fakeSession,
    });

    await getToOtpStep("+919876543211");

    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify otp/i }));

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(fakeSession));
  });

  it("verifies once when Enter is pressed in the code field", async () => {
    const fakeSession = { user: { id: "user-2" } } as unknown as Session;
    const verify = vi.spyOn(otpService, "verifyOtp").mockResolvedValue({ success: true, session: fakeSession });

    await getToOtpStep("+919876543214");

    const input = screen.getByLabelText(/6-digit code/i);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(fakeSession));
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("shows an inline error for wrong OTP", async () => {
    vi.spyOn(otpService, "verifyOtp").mockResolvedValueOnce({
      success: false,
      message: "Incorrect or expired code. Try again.",
    });

    await getToOtpStep("+919876543212");

    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: /verify otp/i }));

    expect(await screen.findByText(/incorrect or expired code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/6-digit code/i)).toBeInTheDocument();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("MR signup succeeds normally when the phone has no existing Doctor account", async () => {
    const fakeSession = { user: { id: "user-mr-1" } } as unknown as Session;
    vi.spyOn(otpService, "verifyOtp").mockResolvedValueOnce({ success: true, session: fakeSession });
    mrState.existingProfile = null;

    await getToOtpStepAsSignup("mr", "+919876543220");
    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify otp/i }));

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(fakeSession));
  });

  it("blocks and signs out an MR signup when the phone already has a Doctor account", async () => {
    const fakeSession = { user: { id: "user-mr-2" } } as unknown as Session;
    vi.spyOn(otpService, "verifyOtp").mockResolvedValueOnce({ success: true, session: fakeSession });
    mrState.existingProfile = { id: "user-mr-2" };

    await getToOtpStepAsSignup("mr", "+919876543221");
    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify otp/i }));

    expect(await screen.findByText(/already has a doctor account/i)).toBeInTheDocument();
    expect(onAuthenticated).not.toHaveBeenCalled();
    const { supabase } = await import("@/integrations/supabase/client");
    expect(supabase.auth.signOut).toHaveBeenCalled();
  });

  it("blocks a Doctor signup when the phone already has an MR account", async () => {
    const fakeSession = { user: { id: "user-doc-1" } } as unknown as Session;
    vi.spyOn(otpService, "verifyOtp").mockResolvedValueOnce({ success: true, session: fakeSession });
    mrState.existingMr = { id: "user-doc-1" };

    await getToOtpStepAsSignup("doctor", "+919876543222");
    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /verify otp/i }));

    expect(await screen.findByText(/already has an mr account/i)).toBeInTheDocument();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("allows changing phone number back to phone step", async () => {
    await getToOtpStep("+919876543213");

    const changePhoneBtn = screen.getByRole("button", { name: /change phone number/i });
    fireEvent.click(changePhoneBtn);

    expect(await screen.findByLabelText(/phone number/i)).toBeInTheDocument();
  });
});
