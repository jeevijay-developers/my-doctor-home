import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormattedPhoneInput } from "@/components/ui/formatted-phone-input";
import { CountryCodeSelect, COUNTRY_CODES } from "@/components/ui/country-code-select";
import { DigitsInput } from "@/components/ui/digits-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import SpecializationSelect from "@/components/shared/SpecializationSelect";
import QualificationInput from "@/components/shared/QualificationInput";
import { lookupPincode, isValidPincode } from "@/lib/pincode";
import { normalizeIndianPhone } from "@/lib/phone";
import { SPECIALIZATIONS } from "@/lib/specializations";
import { ONBOARDING_COMPLETED_EVENT } from "@/lib/onboardingEvents";
import { toast } from "sonner";
import { ArrowRight, ArrowLeft, Loader2, CheckCircle, Stethoscope, Building, Sparkles, Globe, Phone, MapPin, GraduationCap } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { doctorDiscountText, getMrReferralDiscount } from "@/lib/mrDiscountApi";
import { useClaimPendingReferral } from "@/hooks/useClaimPendingReferral";
import { clearStoredReferral, isTerminalClaimCode, normalizeReferralCode } from "@/lib/referralsDiscounts/capture";
import { clearStoredMrCode, getStoredMrCode } from "@/lib/mrReferral";
import {
  MR_VISIBILITY_NOTE, applyReferralCode, applyReferralMessage, getMyMrLink, looksLikeMrCode,
} from "@/lib/mrReferralApi";
import { INDIA_STATES, getCitiesForState } from "@/lib/indiaStatesCities";


// Strips the dial code (longest match wins, e.g. "+1" vs "+91") from an
// E.164 phone like "+919876543210" so it fits the local-number-only field
// next to CountryCodeSelect, which already shows the "+91" part.
// Supabase stores auth phones without the "+" ("919876543210"), so add it back first.
const stripDialCode = (phone: string) => {
  const e164 = phone.startsWith("+") ? phone : `+${phone}`;
  const match = [...COUNTRY_CODES].sort((a, b) => b.dial.length - a.dial.length).find((c) => e164.startsWith(c.dial));
  return match ? e164.slice(match.dial.length) : e164.replace(/^\+/, "");
};

const steps = [
  { num: 1, label: "Your Details", icon: Stethoscope, desc: "Professional info" },
  { num: 2, label: "Your Clinic", icon: Building, desc: "Practice location" },
  { num: 3, label: "Go Live", icon: Sparkles, desc: "Review & launch" },
];

const Onboarding = () => {
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [savedSlug, setSavedSlug] = useState<string>("");
  const [savingStep, setSavingStep] = useState(false);
  // Length of the trial that just started (read back from the saved profile), for the success screen.
  const [trialDays, setTrialDays] = useState<number | null>(null);
  const [form, setForm] = useState({
    full_name: "", specialization: "", specialization_other: "", qualifications: "", experience_years: "",
    clinic_name: "", state: "", city: "", pincode: "", address: "", phone: "", bio: "", consultation_fee: "",
  });
  const navigate = useNavigate();
  // A ?mr= link opened in this tab pre-fills the field (unless the signup already linked the doctor to that MR).
  const [refCode, setRefCode] = useState(() => getStoredMrCode() ?? "");
  const [refBusy, setRefBusy] = useState(false);
  const [refDone, setRefDone] = useState(false);
  // The MR this doctor is already linked to (set at signup from the link, or by Apply). Then the field is read-only.
  const [mrLinked, setMrLinked] = useState<string | null>(null);
  // The MR referral discount (from Super Admin settings), shown once an MR is linked.
  const { data: mrDiscount } = useQuery({ queryKey: ["mr-referral-discount"], queryFn: getMrReferralDiscount, enabled: !!mrLinked, staleTime: 60_000, retry: false });
  const mrDiscountText = doctorDiscountText(mrDiscount);
  // A code saved from a signup link is claimed silently once the doctor is signed in. One code per doctor: not
  // when an MR is already linked.
  useClaimPendingReferral(!checking && !mrLinked);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = "Complete Your Clinic Setup | Doctylia";
    const metaDesc = document.querySelector('meta[name="description"]');
    const prevDesc = metaDesc?.getAttribute("content") ?? null;
    if (metaDesc) {
      metaDesc.setAttribute("content", "Set up your Doctylia clinic profile, specialization, and location to launch your doctor booking website.");
    }
    return () => {
      document.title = prevTitle;
      if (metaDesc && prevDesc !== null) metaDesc.setAttribute("content", prevDesc);
    };
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) { navigate("/auth", { replace: true }); return; }
      const { data: prof } = await supabase.from("profiles").select("onboarding_completed, full_name, specialization, qualifications, experience_years, consultation_fee, bio, clinic_name, state, city, pincode, address, phone").eq("id", user.id).maybeSingle();
      if (prof?.onboarding_completed) { navigate("/admin/dashboard", { replace: true }); return; }
      const name = prof?.full_name || user.user_metadata?.full_name || "";
      const phone = user.phone ? stripDialCode(user.phone) : "";
      // Whatever was saved by an earlier visit comes back, and the wizard opens at the first unfinished step.
      const saved = prof as Record<string, unknown> | null;
      const text = (v: unknown) => (typeof v === "string" ? v : "");
      const savedSpec = text(saved?.specialization);
      const step1Done = !!savedSpec && !!text(saved?.qualifications).trim() && saved?.experience_years != null;
      const step2Done = !!text(saved?.clinic_name).trim() && !!text(saved?.state) && !!text(saved?.city) && !!text(saved?.phone).trim() && !!text(saved?.address).trim();
      setForm((f) => ({
        ...f,
        full_name: name,
        phone: text(saved?.phone) || phone,
        specialization: savedSpec ? (SPECIALIZATIONS.includes(savedSpec) ? savedSpec : "Other") : "",
        specialization_other: savedSpec && !SPECIALIZATIONS.includes(savedSpec) ? savedSpec : "",
        qualifications: text(saved?.qualifications),
        experience_years: saved?.experience_years != null ? String(saved.experience_years) : "",
        // consultation_fee is NOT NULL (default 0), so it only counts as entered once step 1 was saved
        consultation_fee: step1Done && saved?.consultation_fee != null ? String(saved.consultation_fee) : "",
        bio: text(saved?.bio),
        clinic_name: text(saved?.clinic_name),
        state: text(saved?.state),
        city: text(saved?.city),
        pincode: text(saved?.pincode),
        address: text(saved?.address),
      }));
      setStep(!step1Done ? 1 : !step2Done ? 2 : 3);
      try {
        const linked = await getMyMrLink();
        if (linked) { setMrLinked(linked); setRefCode(""); clearStoredMrCode(); }
      } catch {
        // Shown as the normal editable field; Apply still checks on the server.
      }
      setChecking(false);
    });
  }, [navigate]);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-secondary">
        <Loader2 className="h-8 w-8 animate-spin text-royal" />
      </div>
    );
  }

  const update = (key: string, val: string) => setForm((f) => ({ ...f, [key]: val }));

  const updatePincode = (raw: string) => {
    const pincode = raw.replace(/\D/g, "").slice(0, 6);
    const found = isValidPincode(pincode) ? lookupPincode(pincode) : null;
    setForm((f) => ({
      ...f,
      pincode,
      ...(found ? { state: found.state, city: found.city ?? (f.state === found.state ? f.city : "") } : {}),
    }));
  };

  const updatePhone = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    update("phone", digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : raw);
  };

  // Saves one step to the doctor's own profile row WITHOUT onboarding_completed or the slug, then moves on.
  const saveStep = async (patch: Record<string, unknown>, next: number) => {
    setSavingStep(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");
      const { error } = await supabase.from("profiles").update(patch as never).eq("id", user.id);
      if (error) throw error;
      toast.success("Progress saved");
      setStep(next);
    } catch (err: any) {
      toast.error(err.message || "Couldn't save your progress. Please try again.");
    } finally {
      setSavingStep(false);
    }
  };

  const validateStep1 = () => {
    if (!form.full_name.trim()) return toast.error("Please enter your full name");
    if (!form.specialization) return toast.error("Please select your specialization");
    
    if (!form.qualifications.trim()) return toast.error("Please enter your qualifications");
    if (!form.experience_years.trim()) return toast.error("Please enter years of experience");
    if (parseInt(form.experience_years) < 0) return toast.error("Years of experience cannot be negative");
    if (form.consultation_fee.trim() === "") return toast.error("Please enter your consultation fee");
    if (parseInt(form.consultation_fee) < 0) return toast.error("Consultation fee cannot be negative");
    // Saved now (onboarding_completed and the slug stay for the final "Go Live" click), so closing the tab loses nothing.
    saveStep({
      full_name: form.full_name, specialization: form.specialization === "Other" ? (form.specialization_other.trim() || "Other") : form.specialization,
      qualifications: form.qualifications, experience_years: parseInt(form.experience_years) || 0,
      consultation_fee: parseInt(form.consultation_fee) || 0, bio: form.bio.trim().slice(0, 2000) || null,
    }, 2);
  };

  const validateStep2 = () => {
    if (!form.clinic_name.trim()) return toast.error("Please enter your clinic/hospital name");
    if (!form.state) return toast.error("Please select your state");
    if (!form.city) return toast.error("Please select your city");
    if (!form.phone.trim()) return toast.error("Please enter your phone number");
    const digits = normalizeIndianPhone(form.phone);
    if (!/^[6-9]\d{9}$/.test(digits)) return toast.error("Enter a valid 10-digit Indian mobile number (starting with 6/7/8/9)");
    if (form.pincode && !isValidPincode(form.pincode)) return toast.error("Enter a valid 6-digit pincode");
    if (!form.address.trim()) return toast.error("Please enter your full address");
    saveStep({
      clinic_name: form.clinic_name, state: form.state, city: form.city, address: form.address,
      phone: normalizeIndianPhone(form.phone) || form.phone, pincode: isValidPincode(form.pincode) ? form.pincode : null,
    }, 3);
  };

  const generateSlug = (name: string) =>
    name.toLowerCase().replace(/^dr\.?\s*/i, "dr-").replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "");

  const getUniqueSlug = async (name: string) => {
    let slug = generateSlug(name);
    const { data } = await supabase.from("profiles").select("id").eq("slug", slug);
    if (data && data.length > 0) {
      slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    }
    return slug;
  };

  // Optional box, ONE field for an MR code or another doctor's code (the server decides which). A failure here is
  // shown as a message and never blocks onboarding.
  const applyReferral = async () => {
    const code = normalizeReferralCode(refCode);
    if (!code) { toast.error(applyReferralMessage("INVALID_CODE")); return; }
    setRefBusy(true);
    try {
      const res = await applyReferralCode(code);
      if (res?.ok && res.kind === "mr") {
        clearStoredMrCode();
        clearStoredReferral();
        setMrLinked(code);
        toast.success("Referral code applied. Your MR is now linked to your account.");
      } else if (res?.ok) {
        clearStoredReferral();
        setRefDone(true);
        toast.success(res.welcome_percent ? `Referral code applied. You get ${res.welcome_percent}% off your first plan payment.` : "Referral code applied.");
      } else {
        if (res?.code === "ALREADY_APPLIED") { clearStoredMrCode(); clearStoredReferral(); }
        if (isTerminalClaimCode(res?.code)) clearStoredReferral();
        toast.error(applyReferralMessage(res?.code));
      }
    } catch {
      toast.error("Couldn't check the code right now. You can add it later from your account.");
    } finally {
      setRefBusy(false);
    }
  };

  const handleComplete = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");
      const slug = await getUniqueSlug(form.full_name);
      const { error } = await supabase.from("profiles").update({
        full_name: form.full_name, specialization: form.specialization === "Other" ? (form.specialization_other.trim() || "Other") : form.specialization,
        qualifications: form.qualifications, experience_years: parseInt(form.experience_years) || 0,
        clinic_name: form.clinic_name, state: form.state, city: form.city, address: form.address,
        phone: normalizeIndianPhone(form.phone) || form.phone, slug, onboarding_completed: true,
        ...(isValidPincode(form.pincode) ? { pincode: form.pincode } : {}),
        consultation_fee: parseInt(form.consultation_fee) || 0,
        bio: form.bio.trim().slice(0, 2000) || null,
      }).eq("id", user.id);
      if (error) throw error;
      setSavedSlug(slug);
      // The database starts the free trial at this moment; read its length back for the success screen.
      const { data: trial } = await supabase.from("profiles").select("trial_start, trial_end").eq("id", user.id).maybeSingle();
      if (trial?.trial_start && trial?.trial_end) {
        setTrialDays(Math.round((new Date(trial.trial_end).getTime() - new Date(trial.trial_start).getTime()) / 86400000));
      }
      window.dispatchEvent(new Event(ONBOARDING_COMPLETED_EVENT));
      toast.success("Your clinic website is now live!");
      setStep(4);
    } catch (err: any) {
      toast.error(err.message || "Failed to save profile");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-secondary overflow-x-hidden">
      {/* Desktop Sidebar Stepper */}
      <div className="hidden lg:flex w-[300px] gradient-navy-teal p-8 flex-col relative overflow-hidden">
        <div className="absolute top-20 -right-10 w-40 h-40 rounded-full bg-white/5 blur-3xl" />
        <div className="absolute bottom-10 left-5 w-32 h-32 rounded-full bg-spark/10 blur-2xl" />

        <div className="relative z-10 mb-12">
          <Link to="/" className="inline-block">
            <img src="/doctylia-logo.webp" alt="Doctylia" className="h-8 brightness-0 invert mb-1" />
          </Link>
          <p className="text-white/40 text-xs">Setup your practice</p>
        </div>

        <div className="relative z-10 flex-1 space-y-0">
          {steps.map((s, i) => (
            <div key={s.num} className="relative">
              <div className="flex items-start gap-4 py-4">
                <div className="relative">
                  <div className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-300 ${
                    step > s.num ? "bg-spark text-navy" :
                    step === s.num ? "bg-white/20 text-white border border-white/30" :
                    "bg-white/5 text-white/30"
                  }`}>
                    {step > s.num ? (
                      <CheckCircle className="h-5 w-5" />
                    ) : (
                      <s.icon className="h-5 w-5" />
                    )}
                  </div>
                  {i < steps.length - 1 && (
                    <div className={`absolute top-11 left-1/2 -translate-x-1/2 w-0.5 h-8 transition-colors ${
                      step > s.num ? "bg-spark" : "bg-white/10"
                    }`} />
                  )}
                </div>
                <div className="pt-1">
                  <div className={`text-sm font-semibold transition-colors ${
                    step >= s.num ? "text-white" : "text-white/30"
                  }`}>{s.label}</div>
                  <div className="text-xs text-white/40">{s.desc}</div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="relative z-10 text-white/20 text-xs">
          Your data is secure & encrypted
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-lg">
          {/* Mobile Stepper */}
          {step < 4 && (
            <div className="lg:hidden flex items-center justify-center gap-2 mb-6">
              {steps.map((s, i) => (
                <div key={s.num} className="flex items-center gap-2">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold transition-all ${
                    step > s.num ? "bg-success text-white" :
                    step === s.num ? "bg-royal text-white" :
                    "bg-muted text-muted-foreground"
                  }`}>
                    {step > s.num ? <CheckCircle className="h-4 w-4" /> : s.num}
                  </div>
                  {i < steps.length - 1 && (
                    <div className={`w-10 h-0.5 rounded ${step > s.num ? "bg-success" : "bg-muted"}`} />
                  )}
                </div>
              ))}
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.2 }}
            >
              <div className="bg-card rounded-2xl shadow-xl border border-border p-5 sm:p-7">
                {/* Step 1 */}
                {step === 1 && (
                  <div className="space-y-6">
                    <div className="text-center mb-2">
                      <div className="w-14 h-14 rounded-2xl bg-royal/10 flex items-center justify-center mx-auto mb-3">
                        <Stethoscope className="h-7 w-7 text-royal" />
                      </div>
                      <h2 className="font-heading font-bold text-xl text-primary">Tell Us About You</h2>
                      <p className="text-sm text-muted-foreground">Your professional details</p>
                    </div>
                    <div className="space-y-2">
                      <Label>Full Name <span className="text-destructive">*</span></Label>
                      <Input value={form.full_name} onChange={(e) => update("full_name", e.target.value)} placeholder="Rahul Sharma" required className="h-11" />
                    </div>
                    <div className="space-y-2">
                      <Label>Specialization <span className="text-destructive">*</span></Label>
                      <SpecializationSelect value={form.specialization} onValueChange={(v) => update("specialization", v)} className="h-11" />
                    </div>
                    {form.specialization === "Other" && (
                      <div className="space-y-2">
                        <Label className="flex items-center gap-1.5"><Stethoscope className="h-3.5 w-3.5" /> Please specify your specialization</Label>
                        <Input value={form.specialization_other} onChange={(e) => update("specialization_other", e.target.value)} placeholder="e.g. Sports Medicine" className="h-11" />
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label className="flex items-center gap-1.5"><GraduationCap className="h-3.5 w-3.5" /> Qualifications <span className="text-destructive">*</span></Label>
                      <QualificationInput value={form.qualifications} onChange={(v) => update("qualifications", v)} placeholder="MBBS, MD (Cardiology)" className="h-11" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                      <div className="space-y-2">
                        <Label>Years of Experience <span className="text-destructive">*</span></Label>
                        <DigitsInput maxLength={2} value={form.experience_years} onChange={(e) => update("experience_years", e.target.value)} placeholder="15" className="h-11" />
                      </div>
                      <div className="space-y-2">
                        <Label>Consultation Fee (₹) <span className="text-destructive">*</span></Label>
                        <AmountInput value={form.consultation_fee} onChange={(e) => update("consultation_fee", e.target.value)} placeholder="500" className="h-11" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>About / Bio (optional)</Label>
                      <Textarea value={form.bio} onChange={(e) => update("bio", e.target.value)} placeholder="Tell patients about your practice..." rows={3} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="referral-code">Referral code (optional)</Label>
                      {mrLinked ? (
                        <>
                          <p id="referral-code" className="flex h-11 items-center rounded-md border border-input bg-muted/50 px-3 text-sm text-foreground">
                            Referred by your MR ({mrLinked})
                          </p>
                          {mrDiscountText && (
                            <p className="text-xs font-medium text-success" role="note">You get {mrDiscountText}.</p>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="flex gap-2">
                            <Input
                              id="referral-code"
                              value={refCode}
                              onChange={(e) => setRefCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12))}
                              placeholder="Enter referral code (from your MR or a doctor)"
                              className="h-11 uppercase placeholder:normal-case"
                              disabled={refDone}
                              autoComplete="off"
                            />
                            <Button type="button" variant="outline" className="h-11" onClick={applyReferral} disabled={refBusy || refDone || !refCode}>
                              {refDone ? "Applied" : refBusy ? "Checking…" : "Apply"}
                            </Button>
                          </div>
                          {!refDone && looksLikeMrCode(refCode) && (
                            <p className="text-xs text-muted-foreground" role="note">{MR_VISIBILITY_NOTE}</p>
                          )}
                        </>
                      )}
                    </div>
                    <Button className="w-full h-11 bg-royal hover:bg-royal/90 text-white gap-2 font-semibold" onClick={validateStep1} disabled={savingStep}>
                      Next <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}

                {/* Step 2 */}
                {step === 2 && (
                  <div className="space-y-6">
                    <div className="text-center mb-2">
                      <div className="w-14 h-14 rounded-2xl bg-teal/10 flex items-center justify-center mx-auto mb-3">
                        <Building className="h-7 w-7 text-teal" />
                      </div>
                      <h2 className="font-heading font-bold text-xl text-primary">Your Clinic</h2>
                      <p className="text-sm text-muted-foreground">Where do you practice?</p>
                    </div>
                    <div className="space-y-2">
                      <Label className="flex items-center gap-1.5"><Building className="h-3.5 w-3.5" /> Clinic / Hospital Name <span className="text-destructive">*</span></Label>
                      <Input value={form.clinic_name} onChange={(e) => update("clinic_name", e.target.value)} placeholder="Sharma Heart Care" className="h-11" />
                    </div>
                    <div className="space-y-2">
                      <Label className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" /> Pincode</Label>
                      <DigitsInput maxLength={6} value={form.pincode} onChange={(e) => updatePincode(e.target.value)} placeholder="6-digit pincode" className="h-11" />
                      <p className="text-xs text-muted-foreground">We fill in your state and city from the pincode. You can change them.</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                      <div className="space-y-2">
                        <Label className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" /> State <span className="text-destructive">*</span></Label>
                        <Select value={form.state} onValueChange={(v) => setForm((f) => ({ ...f, state: v, city: "" }))}>
                          <SelectTrigger className="h-11"><SelectValue placeholder="Select state" /></SelectTrigger>
                          <SelectContent className="max-h-72">
                            {INDIA_STATES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label className="flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> Phone Number <span className="text-destructive">*</span></Label>
                        <div className="flex h-11 items-stretch rounded-md border border-input overflow-hidden focus-within:ring-1 focus-within:ring-ring">
                          <CountryCodeSelect />
                          <FormattedPhoneInput
                            value={form.phone}
                            onChange={(e) => updatePhone(e.target.value)}
                            placeholder="98765 43210"
                            className="h-full border-0 rounded-none focus-visible:ring-0"
                          />
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                      <div className="space-y-2">
                        <Label className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" /> City <span className="text-destructive">*</span></Label>
                        <Select value={form.city} onValueChange={(v) => update("city", v)} disabled={!form.state}>
                          <SelectTrigger className="h-11"><SelectValue placeholder={form.state ? "Select city" : "Select a state first"} /></SelectTrigger>
                          <SelectContent className="max-h-72">
                            {getCitiesForState(form.state).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Full Address <span className="text-destructive">*</span></Label>
                      <Textarea value={form.address} onChange={(e) => update("address", e.target.value)} placeholder="Building, Street, Area, City" rows={2} />
                    </div>
                    <div className="flex gap-3 pt-1">
                      <Button variant="outline" className="flex-1 h-11 gap-2" onClick={() => setStep(1)}>
                        <ArrowLeft className="h-4 w-4" /> Back
                      </Button>
                      <Button className="flex-1 h-11 bg-royal hover:bg-royal/90 text-white gap-2 font-semibold" onClick={validateStep2} disabled={savingStep}>
                        Next <ArrowRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}

                {/* Step 3 — Review */}
                {step === 3 && (
                  <div className="space-y-5">
                    <div className="text-center mb-2">
                      <div className="w-14 h-14 rounded-2xl bg-success/10 flex items-center justify-center mx-auto mb-3">
                        <Sparkles className="h-7 w-7 text-success" />
                      </div>
                      <h2 className="font-heading font-bold text-xl text-primary">You're Almost Done!</h2>
                      <p className="text-sm text-muted-foreground">Review your details and go live</p>
                    </div>

                    {/* Review Summary */}
                    <div className="bg-secondary rounded-xl p-4 space-y-3 text-sm">
                      {[
                        { label: "Name", value: form.full_name },
                        { label: "Specialization", value: form.specialization },
                        { label: "Qualifications", value: form.qualifications },
                        { label: "Experience", value: `${form.experience_years} years` },
                        { label: "Clinic", value: `${form.clinic_name}, ${form.city}` },
                        { label: "Phone", value: form.phone },
                      ].map((item) => (
                        <div key={item.label} className="flex justify-between">
                          <span className="text-muted-foreground">{item.label}</span>
                          <span className="font-medium text-foreground text-right">{item.value || "—"}</span>
                        </div>
                      ))}
                    </div>

                    {/* Website Preview Mockup */}
                    <div className="rounded-xl border border-border bg-card p-4">
                      <p className="text-xs font-semibold text-muted-foreground mb-2 flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5" /> YOUR WEBSITE PREVIEW
                      </p>
                      <div className="rounded-lg border border-border bg-secondary/50 p-4 space-y-2">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-full bg-royal/10 flex items-center justify-center text-royal font-bold text-lg">
                            {form.full_name?.charAt(0)?.toUpperCase() || "D"}
                          </div>
                          <div>
                            <div className="font-heading font-bold text-sm text-foreground">{form.full_name || "Doctor Name"}</div>
                            <div className="text-xs text-muted-foreground">{form.specialization || "Specialization"}</div>
                            <div className="text-xs text-muted-foreground">{form.clinic_name || "Clinic"}, {form.city || "City"}</div>
                          </div>
                        </div>
                        <div className="flex gap-2 mt-2">
                          <div className="h-7 px-3 rounded-md bg-royal/10 text-royal text-xs flex items-center font-medium">Book Appointment</div>
                          <div className="h-7 px-3 rounded-md bg-teal/10 text-teal text-xs flex items-center font-medium">Services</div>
                        </div>
                      </div>
                    </div>

                    <div className="flex gap-3">
                      <Button variant="outline" className="flex-1 h-11 gap-2" onClick={() => setStep(2)}>
                        <ArrowLeft className="h-4 w-4" /> Back
                      </Button>
                      <Button className="flex-1 h-11 bg-royal hover:bg-royal/90 text-white gap-2 font-semibold" onClick={handleComplete} disabled={loading}>
                        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                        Go Live! <Sparkles className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}

                {/* Step 4 — Success */}
                {step === 4 && (
                  <div className="text-center space-y-5 py-6">
                    <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ type: "spring", stiffness: 200 }}
                      className="w-24 h-24 rounded-full bg-success/10 mx-auto flex items-center justify-center"
                    >
                      <CheckCircle className="h-12 w-12 text-success" />
                    </motion.div>
                    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
                      <h2 className="font-heading font-bold text-2xl text-primary">Your Website is Live! 🎉</h2>
                      <p className="text-muted-foreground mt-2">{trialDays ? `Your ${trialDays}-day free trial has started.` : "Your free trial has started."} Explore your dashboard to customize everything.</p>
                    </motion.div>
                    <div className="flex flex-col gap-3 pt-2">
                      <Button className="w-full h-11 bg-royal hover:bg-royal/90 text-white font-semibold" onClick={() => navigate("/admin/dashboard")}>
                        Go to Dashboard
                      </Button>
                      <Button variant="outline" className="w-full h-11" onClick={() => navigate(`/dr/${savedSlug || generateSlug(form.full_name)}`)}>
                        <Globe className="h-4 w-4 mr-2" /> View My Website
                      </Button>
                    </div>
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

export default Onboarding;
