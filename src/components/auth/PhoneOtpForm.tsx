import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { Loader2, Stethoscope, BriefcaseMedical, Circle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { FormattedPhoneInput } from "@/components/ui/formatted-phone-input";
import { CountryCodeSelect } from "@/components/ui/country-code-select";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { otpService } from "@/lib/auth/otp/otpService";
import { normalizePhoneNumber } from "@/lib/auth/otp/productionOtpService";
import { supabase } from "@/integrations/supabase/client";
import { INDIA_STATES, getCitiesForState } from "@/lib/indiaStatesCities";
import { cn } from "@/lib/utils";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PRIMARY = "#3C83FC";

const ACCOUNT_TYPES: { value: "doctor" | "mr"; title: string; subtitle: string; icon: typeof Stethoscope }[] = [
  { value: "doctor", title: "Doctor", subtitle: "Doctors & clinics", icon: Stethoscope },
  { value: "mr", title: "MR", subtitle: "Medical representatives", icon: BriefcaseMedical },
];

interface Props {
  mode: "login" | "signup";
  onAuthenticated: (session: Session) => void;
  onRequestSignup?: () => void;
  onRequestLogin?: () => void;
  onAccountTypeChange?: (type: "doctor" | "mr") => void;
  /** 10-digit number from a ?phone= link; only a starting value, the OTP still verifies it. */
  initialPhone?: string;
}

const DEFAULT_COOLDOWN_SECONDS = 30;

// Signing up as one account type re-authenticates an existing user when the
// phone already belongs to the other type (Supabase Auth keys users by phone
// globally, so no duplicate row is ever created) — this just tells the user
// clearly instead of silently dropping them into their other account.
async function checkAccountTypeMismatch(userId: string, chosen: "doctor" | "mr"): Promise<string | null> {
  if (chosen === "mr") {
    const { data } = await supabase.from("profiles").select("id").eq("id", userId).maybeSingle();
    if (data) return "This phone number already has a Doctor account on Doctylia. Use a different number to register as an MR.";
  } else {
    const { data } = await (supabase.from("mr_profiles" as any) as any).select("id").eq("id", userId).maybeSingle();
    if (data) return "This phone number already has an MR account on Doctylia. Use a different number to register as a doctor.";
  }
  return null;
}

export default function PhoneOtpForm({ mode, onAuthenticated, onRequestSignup, onRequestLogin, onAccountTypeChange, initialPhone }: Props) {
  const [step, setStep] = useState<"enter-phone" | "enter-otp">("enter-phone");
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [fullName, setFullName] = useState("");
  const [accountType, setAccountType] = useState<"doctor" | "mr">("doctor");
  const [mrState, setMrState] = useState("");
  const [city, setCity] = useState("");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [showSignupLink, setShowSignupLink] = useState(false);
  const [showLoginLink, setShowLoginLink] = useState(false);
  // Login found no account, but an MR has invited this number: point them to signup instead.
  const [invited, setInvited] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [agreedToPolicies, setAgreedToPolicies] = useState(false);
  const [fullNameError, setFullNameError] = useState<string | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [cityError, setCityError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const accountTypeRefs = useRef<Record<"doctor" | "mr", HTMLDivElement | null>>({ doctor: null, mr: null });
  const fullNameRef = useRef<HTMLInputElement>(null);
  const stateRef = useRef<HTMLButtonElement>(null);
  const cityRef = useRef<HTMLButtonElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const termsRef = useRef<HTMLButtonElement>(null);

  const clearFieldErrors = () => {
    setFullNameError(null);
    setStateError(null);
    setCityError(null);
    setEmailError(null);
    setTermsError(null);
  };

  // Validates every signup field in one pass so all problems show at once,
  // then focuses the first invalid field in visual order.
  const validateSignupFields = (): boolean => {
    const isMr = accountType === "mr";
    const errs = {
      fullName: fullName.trim() ? null : "Please enter your full name.",
      state: isMr && !mrState ? "Please select your state." : null,
      city: isMr && !city ? "Please select your city." : null,
      email: !isMr
        ? null
        : !email.trim()
          ? "Please enter your email address."
          : !EMAIL_RE.test(email.trim())
            ? "Please enter a valid email address."
            : null,
      terms: agreedToPolicies ? null : "Please agree to the Terms of Service and Privacy Policy.",
    };
    setFullNameError(errs.fullName);
    setStateError(errs.state);
    setCityError(errs.city);
    setEmailError(errs.email);
    setTermsError(errs.terms);

    const order: [string | null, React.RefObject<HTMLElement>][] = [
      [errs.fullName, fullNameRef],
      [errs.state, stateRef],
      [errs.city, cityRef],
      [errs.email, emailRef],
      [errs.terms, termsRef],
    ];
    const first = order.find(([err]) => err);
    if (first) {
      const el = first[1].current;
      el?.focus();
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    return true;
  };

  const selectAccountType = (value: "doctor" | "mr") => {
    setAccountType(value);
    onAccountTypeChange?.(value);
  };

  useEffect(() => {
    setAgreedToPolicies(false);
    setPhoneError(null);
    setInvited(false);
    clearFieldErrors();
    selectAccountType("doctor");
    setMrState("");
    setCity("");
    setCompany("");
    setEmail("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const sendOtp = async () => {
    if (inFlight.current) return;
    setPhoneError(null);
    setShowSignupLink(false);
    setShowLoginLink(false);
    setInvited(false);

    if (mode === "signup" && !validateSignupFields()) return;

    inFlight.current = true;
    setLoading(true);
    try {
      if (mode === "signup" && accountType === "mr") {
        const { data: checkData, error: checkError } = await supabase.functions.invoke("check-phone-registration", {
          body: { phone: normalizePhoneNumber(phone), account_type: "mr" },
        });
        if (checkError || checkData?.allowed !== true) {
          setPhoneError(
            checkError
              ? "Couldn't verify this number right now. Please try again."
              : "This number is already registered on Doctylia. Please log in, or use a different number to register as an MR."
          );
          if (!checkError) setShowLoginLink(true);
          return;
        }
      }

      const res = await otpService.sendOtp({
        phone,
        mode,
        fullName: mode === "signup" ? fullName : undefined,
        accountType: mode === "signup" ? accountType : undefined,
        state: mode === "signup" && accountType === "mr" ? mrState : undefined,
        city: mode === "signup" && accountType === "mr" ? city : undefined,
        company: mode === "signup" && accountType === "mr" ? company : undefined,
        email: mode === "signup" && accountType === "mr" ? email.trim().toLowerCase() : undefined,
      });

      if (!res.success) {
        if (mode === "login" && res.showSignupLink) {
          // Server-side yes/no only. Any failure here simply falls back to the normal "No account found".
          const { data: inviteData, error: inviteError } = await supabase.functions.invoke("check-phone-invite", {
            body: { phone: normalizePhoneNumber(phone) },
          });
          if (!inviteError && inviteData?.invited === true) {
            setInvited(true);
            return;
          }
        }
        setPhoneError(res.message || "Failed to send OTP.");
        if (res.showSignupLink) {
          setShowSignupLink(true);
        }
        return;
      }

      setStep("enter-otp");
      setCooldownSeconds(DEFAULT_COOLDOWN_SECONDS);
    } catch (err) {
      toast.error((err as Error).message || "Something went wrong");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const id = setInterval(() => setCooldownSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [cooldownSeconds]);

  const verifyOtp = async () => {
    if (inFlight.current) return;
    setOtpError(null);
    setShowSignupLink(false);
    if (!/^\d{6}$/.test(otp)) {
      setOtpError("Enter the 6-digit code.");
      return;
    }
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await otpService.verifyOtp({
        phone,
        otp,
        mode,
      });

      if (!res.success || !res.session) {
        setOtpError(typeof res.message === "string" ? res.message : "Incorrect or expired code. Try again.");
        setOtp("");
        if (res.showSignupLink) {
          setShowSignupLink(true);
        }
        return;
      }

      if (mode === "signup") {
        const mismatch = await checkAccountTypeMismatch(res.session.user.id, accountType);
        if (mismatch) {
          await supabase.auth.signOut();
          setOtpError(mismatch);
          setOtp("");
          return;
        }
      }

      onAuthenticated(res.session);
    } catch (err) {
      toast.error((err as Error).message || "Something went wrong");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  const submitOnEnter = (action: () => void) => (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    action();
  };

  const resend = () => {
    if (cooldownSeconds > 0) return;
    setOtp("");
    setOtpError(null);
    sendOtp();
  };

  if (step === "enter-otp") {
    return (
      <div className="space-y-4">
        {otpService.isMock && (
          <div className="text-xs bg-amber-500/10 text-amber-600 border border-amber-500/20 px-2.5 py-1.5 rounded-md text-center font-medium">
            Development OTP: 123456
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          We sent a 6-digit code to <strong className="text-foreground">{phone}</strong>.
        </p>
        <div>
          <Label htmlFor="otp">6-digit code</Label>
          <InputOTP
            id="otp"
            maxLength={6}
            value={otp}
            onChange={(value) => setOtp(value)}
            autoFocus
            onKeyDown={submitOnEnter(verifyOtp)}
            containerClassName="justify-center"
          >
            <InputOTPGroup className="gap-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <InputOTPSlot
                  key={i}
                  index={i}
                  className="h-12 w-12 rounded-lg border border-royal/40 text-lg font-semibold"
                />
              ))}
            </InputOTPGroup>
          </InputOTP>
          {otpError && <p className="text-xs text-destructive mt-1">{otpError}</p>}
          {showSignupLink && (
            <button
              type="button"
              className="text-xs font-medium hover:underline mt-1 block"
              style={{ color: PRIMARY }}
              onClick={() => {
                setStep("enter-phone");
                setOtp("");
                setOtpError(null);
                setShowSignupLink(false);
                onRequestSignup?.();
              }}
            >
              Sign up instead
            </button>
          )}
        </div>
        <Button
          type="button"
          onClick={verifyOtp}
          disabled={loading}
          className="w-full h-11 text-white font-semibold hover:opacity-90"
          style={{ backgroundColor: PRIMARY }}
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
          Verify OTP
        </Button>
        <button
          type="button"
          onClick={resend}
          disabled={cooldownSeconds > 0 || loading}
          className="text-xs text-muted-foreground disabled:opacity-50 w-full text-center block hover:underline"
        >
          {cooldownSeconds > 0 ? `Resend OTP in ${cooldownSeconds}s` : "Resend OTP"}
        </button>
        <button
          type="button"
          onClick={() => {
            setStep("enter-phone");
            setOtp("");
            setOtpError(null);
          }}
          className="text-xs text-muted-foreground hover:text-foreground w-full text-center block pt-1"
        >
          Change phone number
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {otpService.isMock && (
        <div className="text-xs bg-amber-500/10 text-amber-600 border border-amber-500/20 px-2.5 py-1.5 rounded-md text-center font-medium">
          Development OTP Mode Active (Code: 123456)
        </div>
      )}
      {mode === "signup" && (
        <div>
          <Label id="account-type-label">Account type</Label>
          <div role="radiogroup" aria-labelledby="account-type-label" className="grid grid-cols-2 gap-2 mt-1.5">
            {ACCOUNT_TYPES.map((opt) => {
              const selected = accountType === opt.value;
              const Icon = opt.icon;
              return (
                <div
                  key={opt.value}
                  ref={(el) => { accountTypeRefs.current[opt.value] = el; }}
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectAccountType(opt.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      selectAccountType(opt.value);
                    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                      e.preventDefault();
                      const other = opt.value === "doctor" ? "mr" : "doctor";
                      selectAccountType(other);
                      accountTypeRefs.current[other]?.focus();
                    }
                  }}
                  className={cn(
                    "relative rounded-xl p-2.5 min-h-16 border cursor-pointer transition-colors duration-150",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1565C0] focus-visible:ring-offset-1",
                    selected
                      ? "bg-[#F0F7FF] border-[1.5px] border-[#1565C0]"
                      : "bg-white border-[#E2E8F0] hover:border-[#1565C0]/50",
                  )}
                >
                  <Icon className={cn("h-[18px] w-[18px]", selected ? "text-[#1565C0]" : "text-[#6B7280]")} />
                  {selected ? (
                    <CheckCircle2 className="absolute top-2.5 right-2.5 h-4 w-4 text-[#1565C0]" />
                  ) : (
                    <Circle className="absolute top-2.5 right-2.5 h-4 w-4 text-[#E2E8F0]" />
                  )}
                  <div className={cn("text-sm font-semibold mt-1.5", selected ? "text-[#0D1B6E]" : "text-[#0F172A]")}>
                    {opt.title}
                  </div>
                  <div className="text-xs text-[#6B7280] mt-0.5">{opt.subtitle}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {mode === "signup" && (
        <div>
          <Label htmlFor="phoneFullName">Full Name</Label>
          <Input
            id="phoneFullName"
            ref={fullNameRef}
            value={fullName}
            onChange={(e) => { setFullName(e.target.value); if (e.target.value.trim()) setFullNameError(null); }}
            placeholder={accountType === "mr" ? "Full name" : "Dr. Rahul Sharma"}
            onKeyDown={submitOnEnter(sendOtp)}
            aria-invalid={!!fullNameError}
            className={cn("h-11", fullNameError && "border-destructive focus-visible:ring-destructive")}
          />
          {fullNameError && <p className="text-xs text-destructive mt-1">{fullNameError}</p>}
        </div>
      )}
      {mode === "signup" && accountType === "mr" && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="mrState">State</Label>
              <Select value={mrState} onValueChange={(v) => { setMrState(v); setCity(""); setStateError(null); }}>
                <SelectTrigger id="mrState" ref={stateRef} className={cn("h-11", stateError && "border-destructive")}>
                  <SelectValue placeholder="Select state" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {INDIA_STATES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
              {stateError && <p className="text-xs text-destructive mt-1">{stateError}</p>}
            </div>
            <div>
              <Label htmlFor="mrCity">City</Label>
              <Select value={city} onValueChange={(v) => { setCity(v); setCityError(null); }} disabled={!mrState}>
                <SelectTrigger id="mrCity" ref={cityRef} className={cn("h-11", cityError && "border-destructive")}>
                  <SelectValue placeholder={mrState ? "Select city" : "Select a state first"} />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {getCitiesForState(mrState).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              {cityError && <p className="text-xs text-destructive mt-1">{cityError}</p>}
            </div>
          </div>
          <div>
            <Label htmlFor="mrCompany">Company (optional)</Label>
            <Input
              id="mrCompany"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Optional"
              onKeyDown={submitOnEnter(sendOtp)}
              className="h-11"
            />
          </div>
          <div>
            <Label htmlFor="mrEmail">Email</Label>
            <Input
              id="mrEmail"
              ref={emailRef}
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); if (emailError && EMAIL_RE.test(e.target.value.trim())) setEmailError(null); }}
              placeholder="you@example.com"
              onKeyDown={submitOnEnter(sendOtp)}
              aria-invalid={!!emailError}
              className={cn("h-11", emailError && "border-destructive focus-visible:ring-destructive")}
            />
            {emailError && <p className="text-xs text-destructive mt-1">{emailError}</p>}
          </div>
        </>
      )}
      <div>
        <Label htmlFor="phoneNumber">Phone Number</Label>
        <div className={cn("flex h-11 items-stretch rounded-md border border-input overflow-hidden focus-within:ring-1 focus-within:ring-ring", phoneError && "border-destructive")}>
          <CountryCodeSelect />
          <FormattedPhoneInput
            id="phoneNumber"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98765 4****"
            onKeyDown={submitOnEnter(sendOtp)}
            required
            autoFocus
            className="h-full border-0 rounded-none focus-visible:ring-0"
          />
        </div>
        {invited && (
          <div className="mt-2 rounded-md border border-[#BFD7F6] bg-[#E8F1FC] p-3" role="status">
            <p className="text-sm text-[#0D1B6E]">You've been invited to Doctylia. Create your free account to get started.</p>
            <button
              type="button"
              className="mt-2 rounded-md px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
              style={{ backgroundColor: PRIMARY }}
              onClick={() => onRequestSignup?.()}
            >
              Sign up now
            </button>
          </div>
        )}
        {phoneError && <p className="text-xs text-destructive mt-1">{phoneError}</p>}
        {showSignupLink && (
          <button
            type="button"
            className="text-xs font-medium hover:underline mt-1 block"
            style={{ color: PRIMARY }}
            onClick={() => onRequestSignup?.()}
          >
            Sign up instead
          </button>
        )}
        {showLoginLink && (
          <button
            type="button"
            className="text-xs font-medium hover:underline mt-1 block"
            style={{ color: PRIMARY }}
            onClick={() => onRequestLogin?.()}
          >
            Log In
          </button>
        )}
      </div>
      {mode === "signup" && (
        <div>
        <div className="flex items-start gap-2.5">
          <Checkbox
            id="agree-policies"
            ref={termsRef}
            checked={agreedToPolicies}
            onCheckedChange={(checked) => {
              setAgreedToPolicies(checked === true);
              if (checked === true) setTermsError(null);
            }}
            className={cn("mt-0.5", termsError && "border-destructive")}
          />
          <Label htmlFor="agree-policies" className="text-xs leading-relaxed text-muted-foreground font-normal cursor-pointer">
            I agree to the{" "}
            <Link to="/terms" className="font-medium hover:underline" style={{ color: PRIMARY }}>
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link to="/privacy" className="font-medium hover:underline" style={{ color: PRIMARY }}>
              Privacy Policy
            </Link>
            .
          </Label>
        </div>
        {termsError && <p className="text-xs text-destructive mt-1">{termsError}</p>}
        </div>
      )}
      <Button
        type="button"
        onClick={sendOtp}
        disabled={loading}
        className="w-full h-11 text-white font-semibold hover:opacity-90"
        style={{ backgroundColor: PRIMARY }}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
        Send OTP
      </Button>
    </div>
  );
}

