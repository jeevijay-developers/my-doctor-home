import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle, Loader2, PartyPopper, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import MrReferralCards from "@/components/mr/MrReferralCards";
import { useMrProfile } from "@/hooks/useMrProfile";
import { usePanelTheme } from "@/hooks/usePanelTheme";
import { INDIA_STATES, getCitiesForState } from "@/lib/indiaStatesCities";
import { formatMrPhone, validateMrProfile, type MrProfileErrors, type MrProfileValues } from "@/lib/mrProfile";
import { readMrOnboarding } from "@/lib/mrOnboardingStatus";
import { MR_ONBOARDING_COMPLETED_EVENT } from "@/lib/onboardingEvents";
import { cn } from "@/lib/utils";

const steps = [
  { num: 1, label: "Your Details", desc: "Where you work", icon: UserRound },
  { num: 2, label: "You're all set", desc: "Start referring", icon: CheckCircle },
];

// Server error codes -> the field they belong to.
const SERVER_FIELD: Record<string, keyof MrProfileValues> = {
  INVALID_NAME: "fullName",
  INVALID_STATE: "state",
  INVALID_CITY: "city",
  INVALID_COMPANY: "company",
};

// Shown once after the short signup. Completion happens when Step 1 is saved; Step 2 is only the success screen.
const MrOnboarding = () => {
  const { profile, loading, error, save } = useMrProfile();
  // No toggle on this screen, but it follows the theme the MR chose (same key as the dashboard, light by default).
  usePanelTheme("doctylia-mr-theme", "light");
  const [step, setStep] = useState<1 | 2>(1);
  const [values, setValues] = useState<MrProfileValues | null>(null);
  const [errors, setErrors] = useState<MrProfileErrors>({});
  const [saving, setSaving] = useState(false);
  const [going, setGoing] = useState(false);

  // Pre-fill once from the signup data (name from signup; the rest is empty).
  useEffect(() => {
    if (profile && !values) {
      setValues({
        fullName: profile.full_name ?? "",
        state: profile.state ?? "",
        city: profile.city ?? "",
        company: profile.company ?? "",
      });
    }
  }, [profile, values]);

  const setField = <K extends keyof MrProfileValues>(key: K, value: MrProfileValues[K]) => {
    setValues((v) => (v ? { ...v, [key]: value } : v));
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  };

  const next = async () => {
    if (!values || saving) return;
    const found = validateMrProfile(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    const res = await save(values, true);
    setSaving(false);
    if (res.ok) {
      setStep(2);
      return;
    }
    const field = Object.entries(SERVER_FIELD).find(([code]) => res.code.includes(code))?.[1];
    if (field) setErrors({ [field]: "Please check this field." });
    else if (res.code.includes("ACCOUNT_NOT_ACTIVE")) toast.error("Your account is not active, so your details can't be saved.");
    else toast.error("Couldn't save your details. Please try again.");
  };

  // Re-read the saved state first, then tell MrRoute (which sends the MR on to /mr once it sees "complete").
  // A full page load to /mr is the fallback if that does not happen, so the MR is never stuck on this screen.
  const goToDashboard = async () => {
    if (!profile || going) return;
    setGoing(true);
    const state = await readMrOnboarding(profile.id);
    if (state === "error") {
      setGoing(false);
      toast.error("Couldn't open your dashboard. Please try again.");
      return;
    }
    window.dispatchEvent(new Event(MR_ONBOARDING_COMPLETED_EVENT));
    setTimeout(() => window.location.assign("/mr"), 2500);
  };

  if (loading || (profile && !values)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-royal" />
      </div>
    );
  }
  if (error || !profile || !values) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-secondary px-4">
        <div className="max-w-md w-full bg-card rounded-2xl shadow-xl border border-border p-8 text-center space-y-4">
          <h1 className="font-heading font-bold text-xl text-primary dark:text-foreground">We couldn't load your details</h1>
          <p className="text-sm text-muted-foreground">Please refresh the page and try again.</p>
          <Button onClick={() => window.location.reload()}>Try again</Button>
        </div>
      </div>
    );
  }

  const errBorder = (key: keyof MrProfileValues) => (errors[key] ? "border-destructive focus-visible:ring-destructive" : "");

  return (
    <div className="min-h-screen flex bg-secondary overflow-x-hidden">
      {/* Desktop stepper */}
      <div className="hidden lg:flex w-[300px] gradient-navy-teal p-8 flex-col relative overflow-hidden">
        <div className="absolute top-20 -right-10 w-40 h-40 rounded-full bg-white/5 blur-3xl" />
        <div className="absolute bottom-10 left-5 w-32 h-32 rounded-full bg-spark/10 blur-2xl" />

        <div className="relative z-10 mb-12">
          <Link to="/" className="inline-block">
            <img src="/doctylia-logo.webp" alt="Doctylia" className="h-8 brightness-0 invert mb-1" />
          </Link>
          <p className="text-white/40 text-xs">Set up your MR account</p>
        </div>

        <div className="relative z-10 flex-1 space-y-0">
          {steps.map((s, i) => (
            <div key={s.num} className="relative">
              <div className="flex items-start gap-4 py-4">
                <div className="relative">
                  <div
                    className={cn(
                      "w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-300",
                      step > s.num
                        ? "bg-spark text-navy"
                        : step === s.num
                          ? "bg-white/20 text-white border border-white/30"
                          : "bg-white/5 text-white/30",
                    )}
                  >
                    {step > s.num ? <CheckCircle className="h-5 w-5" /> : <s.icon className="h-5 w-5" />}
                  </div>
                  {i < steps.length - 1 && (
                    <div
                      className={cn(
                        "absolute top-11 left-1/2 -translate-x-1/2 w-0.5 h-8 transition-colors",
                        step > s.num ? "bg-spark" : "bg-white/10",
                      )}
                    />
                  )}
                </div>
                <div className="pt-1">
                  <div className={cn("text-sm font-semibold transition-colors", step >= s.num ? "text-white" : "text-white/30")}>
                    {s.label}
                  </div>
                  <div className="text-xs text-white/40">{s.desc}</div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="relative z-10 text-white/20 text-xs">Your data is secure & encrypted</div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-lg">
          {/* Mobile stepper */}
          <div className="lg:hidden flex items-center justify-center gap-2 mb-6">
            {steps.map((s, i) => (
              <div key={s.num} className="flex items-center gap-2">
                <div
                  className={cn(
                    "w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold transition-all",
                    step > s.num ? "bg-success text-white" : step === s.num ? "bg-royal dark:bg-primary text-white" : "bg-muted text-muted-foreground",
                  )}
                >
                  {step > s.num ? <CheckCircle className="h-4 w-4" /> : s.num}
                </div>
                {i < steps.length - 1 && <div className={cn("w-10 h-0.5 rounded", step > s.num ? "bg-success" : "bg-muted")} />}
              </div>
            ))}
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.2 }}
            >
              <div className="bg-card rounded-2xl shadow-xl border border-border p-5 sm:p-7">
                {step === 1 && (
                  <form
                    noValidate
                    onSubmit={(e) => {
                      e.preventDefault();
                      next();
                    }}
                    className="space-y-5"
                  >
                    <div className="text-center mb-2">
                      <h1 className="font-heading font-bold text-xl text-primary dark:text-foreground">Your Details</h1>
                      <p className="text-sm text-muted-foreground">Tell us a little about you to finish setting up</p>
                    </div>

                    <div>
                      <Label htmlFor="mrObName">Full name</Label>
                      <Input
                        id="mrObName"
                        value={values.fullName}
                        onChange={(e) => setField("fullName", e.target.value)}
                        aria-invalid={!!errors.fullName}
                        className={cn("h-11", errBorder("fullName"))}
                      />
                      {errors.fullName && <p className="mt-1 text-xs text-destructive">{errors.fullName}</p>}
                    </div>

                    <div>
                      <Label htmlFor="mrObPhone">Phone number</Label>
                      <Input id="mrObPhone" value={formatMrPhone(profile.phone)} readOnly disabled className="h-11" />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="mrObState">State</Label>
                        <Select
                          value={values.state}
                          onValueChange={(v) => {
                            setField("state", v);
                            setField("city", "");
                          }}
                        >
                          <SelectTrigger id="mrObState" className={cn("h-11", errors.state && "border-destructive")}>
                            <SelectValue placeholder="Select state" />
                          </SelectTrigger>
                          <SelectContent className="max-h-72">
                            {INDIA_STATES.map((s) => (
                              <SelectItem key={s} value={s}>{s}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {errors.state && <p className="mt-1 text-xs text-destructive">{errors.state}</p>}
                      </div>
                      <div>
                        <Label htmlFor="mrObCity">City</Label>
                        <Select value={values.city} onValueChange={(v) => setField("city", v)} disabled={!values.state}>
                          <SelectTrigger id="mrObCity" className={cn("h-11", errors.city && "border-destructive")}>
                            <SelectValue placeholder={values.state ? "Select city" : "Select a state first"} />
                          </SelectTrigger>
                          <SelectContent className="max-h-72">
                            {getCitiesForState(values.state).map((c) => (
                              <SelectItem key={c} value={c}>{c}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {errors.city && <p className="mt-1 text-xs text-destructive">{errors.city}</p>}
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="mrObCompany">Company (optional)</Label>
                      <Input
                        id="mrObCompany"
                        value={values.company}
                        onChange={(e) => setField("company", e.target.value)}
                        placeholder="Optional"
                        aria-invalid={!!errors.company}
                        className={cn("h-11", errBorder("company"))}
                      />
                      {errors.company && <p className="mt-1 text-xs text-destructive">{errors.company}</p>}
                    </div>

                    <Button type="submit" disabled={saving} className="w-full h-11 bg-royal dark:bg-primary text-white font-semibold hover:bg-royal/90 dark:hover:bg-primary/90">
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Next"}
                    </Button>
                  </form>
                )}

                {step === 2 && (
                  <div className="space-y-5">
                    <div className="text-center">
                      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-success/15">
                        <PartyPopper className="h-7 w-7 text-success" />
                      </div>
                      <h1 className="font-heading font-bold text-xl text-primary dark:text-foreground">You're all set!</h1>
                      <p className="text-sm text-muted-foreground">Share your code or link with doctors to start earning.</p>
                    </div>
                    <MrReferralCards stacked />
                    <Button
                      className="w-full h-11 bg-royal dark:bg-primary text-white font-semibold hover:bg-royal/90 dark:hover:bg-primary/90"
                      disabled={going}
                      onClick={goToDashboard}
                    >
                      {going ? <Loader2 className="h-4 w-4 animate-spin" /> : "Go to dashboard"}
                    </Button>
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

export default MrOnboarding;
