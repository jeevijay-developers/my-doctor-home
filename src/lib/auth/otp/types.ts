import type { Session } from "@supabase/supabase-js";

export interface SendOtpParams {
  phone: string;
  mode: "login" | "signup";
  fullName?: string;
  /** Signup only. Defaults to "doctor" when omitted. */
  accountType?: "doctor" | "mr";
  /** Signup only, MR account type. */
  state?: string;
  /** Signup only, MR account type. */
  city?: string;
  /** Signup only, MR account type. */
  company?: string;
  /** Signup only, MR account type. */
  email?: string;
  /** Signup only. A hint for the server, which validates it (see src/lib/mrReferral.ts). */
  referralCode?: string;
}

export interface SendOtpResult {
  success: boolean;
  message?: string;
  retryAfterSeconds?: number;
  showSignupLink?: boolean;
}

export interface VerifyOtpParams {
  phone: string;
  otp: string;
  mode: "login" | "signup";
}

export interface VerifyOtpResult {
  success: boolean;
  session?: Session;
  message?: string;
  attemptsRemaining?: number;
  showSignupLink?: boolean;
}

export interface OtpService {
  isMock: boolean;
  sendOtp(params: SendOtpParams): Promise<SendOtpResult>;
  verifyOtp(params: VerifyOtpParams): Promise<VerifyOtpResult>;
}
