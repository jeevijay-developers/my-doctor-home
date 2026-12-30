import { memo, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ChevronDown, Plus, User, Phone } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/phone-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import VitalsFormFields from "./VitalsFormFields";
import ReasonForVisitField from "./ReasonForVisitField";
import ServiceSelect, { DEFAULT_SERVICE, type ServiceOption } from "./ServiceSelect";
import { blankVitalsForm, buildVitalsPayload, recordAppointmentVitals, validateVitalsForm } from "@/lib/rx/recordVitals";
import { toast } from "sonner";
import { isValidIndianPhone, normalizeIndianPhone, phoneErrorMessage } from "@/lib/phone";
import { clinicToday, nextBookableTime } from "@/lib/queue";
import { PaymentCollectFields } from "../PaymentCollect";
import PatientVitalsFields from "../PatientVitalsFields";
import { methodNeedsReference, paymentDbErrorMessage, paymentReferenceError, paymentReferenceToStore } from "@/lib/paymentDetails";
import { nameError, parseWeight, vitalsErrors } from "@/lib/patientIntake";
import { generateBookingToken } from "@/lib/bookingToken";
import { defaultAppointmentAmount } from "@/lib/appointmentAmount";
import PractitionerSelect from "../PractitionerSelect";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { useSlotAvailability } from "@/hooks/useSlotAvailability";
import { reasonsFor } from "@/lib/rx/specialityReasons";
import { staffSlotsFor } from "@/lib/practitioners/staffSlots";
import type { HoursRow } from "@/lib/practitioners/hours";

type Props = {
  profile: { id: string; consultation_fee?: number | null; specialization?: string | null } | null;
  writeDisabled: boolean;
  isMulti: boolean;
  byId: (id: string | null | undefined) => { slot_duration_minutes?: number | null; specialization?: string | null } | null | undefined;
  primaryId: string | null;
  /** Doctor pre-selected when the dialog opens (filtered doctor, else the logged-in doctor). */
  getDefaultPractitionerId: () => string | null;
  /** Called after a booking was saved (the page reloads its list). */
  onSaved: () => void;
};

const NewAppointmentDialog = ({ profile, writeDisabled, isMulti, byId, primaryId, getDefaultPractitionerId, onSaved }: Props) => {
  const [showNew, setShowNew] = useState(false);
  const blankNewAppt = () => ({
    patient_name: "", patient_phone: "", chief_complaint: "", service_name: DEFAULT_SERVICE, appointment_type: "clinic",
    patient_age: "", patient_gender: "", patient_weight: "",
    // Starts on the next minute that can still be booked; staff can type any other time.
    date: clinicToday(), time_slot: nextBookableTime(),
    amount: defaultAppointmentAmount(profile?.consultation_fee),
    status: "pending",
  });
  const [newAppt, setNewAppt] = useState(blankNewAppt);
  // Walk-ins pay on the spot, so the booking dialog records the payment by default.
  const [countersPaid, setCountersPaid] = useState(true);
  const [payMethod, setPayMethod] = useState<string>("cash");
  const [payRef, setPayRef] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  // The time the form suggested itself; anything else was typed by staff and is left alone.
  const autoTimeRef = useRef("");
  const [newPractitionerId, setNewPractitionerId] = useState<string | null>(null);
  // Suggestions for the reason box and the service list; a failed load just leaves them out.
  const [pastReasons, setPastReasons] = useState<string[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  // A typed amount is never replaced by a service price.
  const amountTypedRef = useRef(false);
  // Optional vitals taken at the counter, saved right after the booking (weight is asked above).
  const [vitals, setVitals] = useState(blankVitalsForm);
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const [slotConflict, setSlotConflict] = useState<{ time: string } | null>(null);

  const handleNewOpenChange = (open: boolean) => {
    setShowNew(open);
    if (open) {
      const blank = blankNewAppt();
      autoTimeRef.current = blank.time_slot;
      setVitals(blankVitalsForm()); setVitalsOpen(false);
      amountTypedRef.current = false;
      setNewAppt(blank); setCountersPaid(true); setPayMethod("cash"); setPayRef(""); setSubmitAttempted(false);
      // Default to the doctor being filtered on, else the logged-in doctor; otherwise the
      // front desk must choose.
      setNewPractitionerId(getDefaultPractitionerId());
    }
  };

  const saveVitalsAfterBooking = async (token: string, payload: NonNullable<ReturnType<typeof buildVitalsPayload>>): Promise<boolean> => {
    try {
      const { data } = await supabase.from("appointments").select("id").eq("doctor_id", profile!.id).eq("token_number", token).maybeSingle();
      if (!data?.id) return false;
      return (await recordAppointmentVitals(data.id, payload)).ok;
    } catch {
      return false;
    }
  };

  const addAppointment = async () => {
    if (!profile || adding) return;
    setSubmitAttempted(true);
    const nameProblem = nameError(newAppt.patient_name);
    if (nameProblem) { toast.error(nameProblem); return; }
    if (!newAppt.patient_phone.trim()) { toast.error("Phone number is required"); return; }
    if (!isValidIndianPhone(newAppt.patient_phone)) { toast.error(phoneErrorMessage); return; }
    if (!newAppt.chief_complaint.trim()) { toast.error("Reason for visit is required"); return; }
    const vitalsProblem = Object.values(vitalsErrors({ age: newAppt.patient_age, gender: newAppt.patient_gender, weight: newAppt.patient_weight }))[0];
    if (vitalsProblem) { toast.error(vitalsProblem); return; }
    const vitalsPayload = buildVitalsPayload(blankVitalsForm(), { ...vitals, weight: "" });
    const vitalsProblem2 = Object.values(validateVitalsForm({ ...vitals, weight: "" }))[0];
    if (vitalsProblem2) { setVitalsOpen(true); toast.error(vitalsProblem2); return; }
    if (newAppt.amount < 0) { toast.error("Amount cannot be negative"); return; }
    if (isMulti && !newPractitionerId) { toast.error(practitionerErrorMessage("PRACTITIONER_REQUIRED")); return; }
    const practitionerPatch = isMulti && newPractitionerId ? { practitioner_id: newPractitionerId } : {};
    const paidNow = countersPaid && Number(newAppt.amount) > 0;
    if (paidNow) {
      const refProblem = paymentReferenceError(payMethod, payRef);
      if (refProblem) { toast.error(refProblem); return; }
    }
    if (!newAppt.time_slot) { toast.error("Please select a time slot"); return; }
    // Staff may book at any time of day: working hours and closed days are not enforced here,
    // only that the moment is not already past. The clinic runs on Indian time whatever the
    // browser's zone is.
    let slotTime = newAppt.time_slot;
    if (new Date(`${newAppt.date}T${slotTime}:00+05:30`).getTime() < Date.now()) {
      // The pre-filled "now" goes stale while the form is being filled in; move it forward
      // instead of failing. A time the staff member chose themselves is never changed.
      if (newAppt.date === clinicToday() && slotTime === autoTimeRef.current) {
        slotTime = nextBookableTime();
        setNewAppt((prev) => ({ ...prev, time_slot: slotTime }));
        autoTimeRef.current = slotTime;
      } else {
        toast.error("Cannot book an appointment for a past date or time slot.");
        return;
      }
    }
    const normalizedPhone = normalizeIndianPhone(newAppt.patient_phone);

    // Locked synchronously (state updates are not instant), so a quick double click cannot
    // insert two bookings.
    if (addingRef.current) return;
    addingRef.current = true;
    setAdding(true);
    try {
      let slotCheck = supabase
        .from("appointments").select("*", { count: "exact", head: true })
        .eq("doctor_id", profile.id).eq("date", newAppt.date).eq("time_slot", slotTime)
        .eq("appointment_type", "clinic")
        .neq("status", "cancelled");
      // Slots are per doctor in a multi-doctor clinic.
      if (isMulti && newPractitionerId) slotCheck = slotCheck.eq("practitioner_id", newPractitionerId);
      const { count: taken, error: takenError } = await slotCheck;
      if (takenError) { toast.error("Could not check that slot. Please try again."); return; }
      if ((taken ?? 0) >= 1) {
        setSlotConflict({ time: slotTime });
        return;
      }

      const token = generateBookingToken();
      const { status, time_slot: _typedSlot, patient_age, patient_gender, patient_weight, ...rest } = newAppt;
      const { error } = await supabase.from("appointments").insert({
        doctor_id: profile.id, ...practitionerPatch, ...rest, time_slot: slotTime, service_name: rest.service_name.trim(), chief_complaint: rest.chief_complaint.trim(),
        patient_name: rest.patient_name.trim(),
        appointment_type: "clinic",
        patient_phone: normalizedPhone,
        patient_age: Number(patient_age), patient_gender, patient_weight: parseWeight(patient_weight),
        token_number: token, status: status as any,
        payment_status: (paidNow ? "paid" : "pending") as any,
        ...(paidNow ? {
          payment_method: payMethod, paid_at: new Date().toISOString(),
          payment_reference: paymentReferenceToStore(payMethod, payRef),
        } : {}),
      } as any);
      if (error) {
        const paymentProblem = paymentDbErrorMessage(error);
        if (paymentProblem) {
          toast.error(paymentProblem);
        } else if (error.message.includes("MONTHLY_APPOINTMENT_CAP_REACHED")) {
          toast.error("You've reached your plan's monthly appointment limit. Upgrade to Premium for unlimited appointments.");
        } else if (error.message.includes("SLOT_FULL")) {
          setSlotConflict({ time: slotTime });
        } else if (error.message.includes("SLOT_IN_PAST")) {
          toast.error("Cannot book an appointment for a past date or time slot.");
        } else if (practitionerErrorMessage(error.message)) {
          toast.error(practitionerErrorMessage(error.message));
        } else {
          toast.error("Could not add appointment");
        }
        return;
      }

      // The database creates the patient record when staff book (so walk-ins show up in
      // Patients straight away) and counts the visit once, when the appointment completes.
      setShowNew(false);
      setSlotConflict(null);
      const blank = blankNewAppt();
      autoTimeRef.current = blank.time_slot;
      setNewAppt(blank);
      setVitals(blankVitalsForm());
      onSaved();
      if (vitalsPayload) {
        // The booking stands whatever happens here: a failure only means the vitals must be added later.
        const saved = await saveVitalsAfterBooking(token, vitalsPayload);
        if (saved) toast.success("Appointment added with vitals");
        else toast.warning("Booked, but vitals not saved. Add them from the appointment.");
      } else {
        toast.success("Appointment added");
      }
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  };

  // Clinic hours and slot length for the booking dialog (loaded when it opens).
  const clinicId = profile?.id;
  const [hoursState, setHoursState] = useState<{ status: "loading" | "ready" | "failed"; rows: HoursRow[]; slotMinutes: number | null }>(
    { status: "loading", rows: [], slotMinutes: null },
  );
  useEffect(() => {
    if (!showNew || !clinicId) return;
    let cancelled = false;
    setHoursState({ status: "loading", rows: [], slotMinutes: null });
    (async () => {
      try {
        const [hours, settings] = await Promise.all([
          supabase.from("working_hours").select("*").eq("doctor_id", clinicId),
          supabase.from("website_settings").select("slot_duration_minutes").eq("doctor_id", clinicId),
        ]);
        if (cancelled) return;
        if (hours.error) { setHoursState({ status: "failed", rows: [], slotMinutes: null }); return; }
        const s = Array.isArray(settings.data) ? settings.data[0] : settings.data;
        const mins = Number((s as { slot_duration_minutes?: number | null } | null | undefined)?.slot_duration_minutes);
        setHoursState({ status: "ready", rows: (hours.data ?? []) as unknown as HoursRow[], slotMinutes: mins > 0 ? mins : null });
      } catch {
        if (!cancelled) setHoursState({ status: "failed", rows: [], slotMinutes: null });
      }
    })();
    return () => { cancelled = true; };
  }, [showNew, clinicId]);

  useEffect(() => {
    if (!showNew || !clinicId) return;
    let cancelled = false;
    setServices([]);
    (async () => {
      try {
        const { data } = await supabase.from("services").select("name, price").eq("doctor_id", clinicId).eq("active", true).order("sort_order");
        if (!cancelled) setServices((data ?? []) as ServiceOption[]);
      } catch { /* only "Consultation" is offered */ }
    })();
    return () => { cancelled = true; };
  }, [showNew, clinicId]);

  const historyDoctorId = isMulti ? newPractitionerId : null;
  useEffect(() => {
    if (!showNew || !clinicId) return;
    let cancelled = false;
    setPastReasons([]);
    (async () => {
      try {
        let query = supabase.from("appointments").select("chief_complaint").eq("doctor_id", clinicId).not("chief_complaint", "is", null);
        if (historyDoctorId) query = query.eq("practitioner_id", historyDoctorId);
        const { data } = await query.order("created_at", { ascending: false }).limit(500);
        if (!cancelled) setPastReasons((data ?? []).map((r) => r.chief_complaint ?? "").filter(Boolean));
      } catch { /* no suggestions */ }
    })();
    return () => { cancelled = true; };
  }, [showNew, clinicId, historyDoctorId]);

  const todayStr = clinicToday();
  const slotPlan = hoursState.status === "loading"
    ? { slots: [] as string[], mode: "loading" as const, windows: [] as [string, string][] }
    : staffSlotsFor({
        // A failed load behaves as "no hours configured": the old list, nothing regresses.
        rows: hoursState.rows,
        date: newAppt.date,
        isMulti,
        practitionerId: newPractitionerId,
        primaryId,
        durationMinutes: (isMulti && newPractitionerId ? byId(newPractitionerId)?.slot_duration_minutes : null) || hoursState.slotMinutes,
      });
  // Live view of whether the exact chosen time already has a booking, so staff get an early
  // warning before the submit-time duplicate check runs.
  const slotDoctorId = showNew && clinicId ? clinicId : null;
  const { isFull } = useSlotAvailability(slotDoctorId, newAppt.date, "clinic", isMulti ? newPractitionerId : null);
  const chosenSlotTaken = !!newAppt.time_slot && isFull(newAppt.time_slot);

  // Any time of day can be booked, so a chosen time is never cleared. Only the suggestion
  // follows the date: today it is the next bookable minute (a time already past is replaced);
  // on a later day an untouched suggestion becomes the doctor's opening time when known.
  useEffect(() => {
    if (!showNew) return;
    const setAuto = (raw: string) => {
      // Working hours come from a SQL `time` column ("14:00:00"); the time input and the
      // booking use HH:MM.
      const t = raw.slice(0, 5);
      autoTimeRef.current = t;
      setNewAppt((prev) => (prev.time_slot === t ? prev : { ...prev, time_slot: t }));
    };
    if (newAppt.date === clinicToday()) {
      const past = !newAppt.time_slot || new Date(`${newAppt.date}T${newAppt.time_slot}:00+05:30`).getTime() < Date.now();
      if (past) setAuto(nextBookableTime());
    } else if (newAppt.time_slot && newAppt.time_slot === autoTimeRef.current) {
      const opening = slotPlan.mode === "hours" ? slotPlan.windows[0]?.[0] : undefined;
      if (opening) setAuto(opening);
    } else if (!newAppt.time_slot) {
      setAuto(slotPlan.mode === "hours" ? slotPlan.windows[0]?.[0] ?? "09:00" : "09:00");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNew, newAppt.date, newPractitionerId, slotPlan.mode]);

  return (
    <>
      <Dialog open={showNew} onOpenChange={handleNewOpenChange}>
        <DialogTrigger asChild>
          <Button
            className="bg-royal hover:bg-royal/90"
            disabled={writeDisabled}
            title={writeDisabled ? "Upgrade to continue editing" : undefined}
          >
            <Plus className="h-4 w-4 mr-1" /> New Appointment
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add Appointment</DialogTitle></DialogHeader>
          <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="new-appt-name" className="flex items-center gap-1.5"><User className="h-3.5 w-3.5" /> Patient Name *</Label>
                <Input id="new-appt-name" placeholder="Full name" maxLength={100} value={newAppt.patient_name} onChange={(e) => setNewAppt({ ...newAppt, patient_name: e.target.value })} aria-invalid={submitAttempted && !!nameError(newAppt.patient_name)} className="h-10" />
                {submitAttempted && nameError(newAppt.patient_name) && (
                  <p className="text-[11px] text-destructive">{nameError(newAppt.patient_name)}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-appt-phone" className="flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> Phone *</Label>
                <PhoneInput id="new-appt-phone" value={newAppt.patient_phone} onChange={(e) => setNewAppt({ ...newAppt, patient_phone: e.target.value })} placeholder="10-digit mobile number" className="h-10" />
                {newAppt.patient_phone && !isValidIndianPhone(newAppt.patient_phone) ? (
                  <p className="text-[11px] text-destructive">{phoneErrorMessage}</p>
                ) : submitAttempted && !newAppt.patient_phone.trim() ? (
                  <p className="text-[11px] text-destructive">Phone number is required</p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">Repeat visits join the same patient record, and the patient can follow the queue.</p>
                )}
              </div>
            </div>
            <PatientVitalsFields
              idPrefix="new-appt"
              age={newAppt.patient_age}
              gender={newAppt.patient_gender}
              weight={newAppt.patient_weight}
              onChange={(patch) => setNewAppt((prev) => ({
                ...prev,
                ...(patch.age !== undefined ? { patient_age: patch.age } : {}),
                ...(patch.gender !== undefined ? { patient_gender: patch.gender } : {}),
                ...(patch.weight !== undefined ? { patient_weight: patch.weight } : {}),
              }))}
              errors={submitAttempted ? vitalsErrors({ age: newAppt.patient_age, gender: newAppt.patient_gender, weight: newAppt.patient_weight }) : {}}
            />
            {isMulti && (
              <div className="space-y-1.5">
                <Label htmlFor="new-appt-doctor">Doctor *</Label>
                <PractitionerSelect id="new-appt-doctor" options="bookable" required value={newPractitionerId} onChange={setNewPractitionerId} />
                {submitAttempted && !newPractitionerId && (
                  <p className="text-[11px] text-destructive">{practitionerErrorMessage("PRACTITIONER_REQUIRED")}</p>
                )}
              </div>
            )}
            <ReasonForVisitField
              value={newAppt.chief_complaint}
              onChange={(chief_complaint) => setNewAppt((prev) => ({ ...prev, chief_complaint }))}
              history={pastReasons}
              suggestions={reasonsFor((isMulti ? byId(newPractitionerId)?.specialization : null) || profile?.specialization).map((r) => r.label)}
              invalid={submitAttempted && !newAppt.chief_complaint.trim()}
            />
            <ServiceSelect
              value={newAppt.service_name}
              services={services}
              onChange={(service_name, price) => setNewAppt((prev) => ({
                ...prev,
                service_name,
                ...(amountTypedRef.current ? {} : { amount: price && price > 0 ? price : defaultAppointmentAmount(profile?.consultation_fee) }),
              }))}
            />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="new-appt-date">Date</Label>
                <Input id="new-appt-date" type="date" min={todayStr} value={newAppt.date} onChange={(e) => setNewAppt({ ...newAppt, date: e.target.value })} className="h-10" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-appt-time">Time Slot</Label>
                <Input
                  id="new-appt-time"
                  type="time"
                  value={newAppt.time_slot}
                  min={newAppt.date === todayStr ? nextBookableTime() : undefined}
                  onChange={(e) => { autoTimeRef.current = ""; setNewAppt({ ...newAppt, time_slot: e.target.value }); }}
                  aria-label="Time slot"
                  aria-invalid={(submitAttempted && !newAppt.time_slot) || chosenSlotTaken}
                  className="h-10"
                />
                {submitAttempted && !newAppt.time_slot && (
                  <p className="text-[11px] text-destructive">Please select a time slot</p>
                )}
                {chosenSlotTaken && (
                  <p className="text-[11px] text-destructive" data-testid="slot-taken-hint">That time is already booked.</p>
                )}
                {slotPlan.mode === "closed" && (
                  <p className="text-[11px] text-muted-foreground" data-testid="slot-closed-hint">Doctor is closed on this day, but you can still book any time.</p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <div className="h-10 flex items-center px-3 rounded-md border border-border bg-muted/40 text-sm text-foreground">
                  Clinic Visit
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Amount (₹)</Label>
                <AmountInput placeholder="0" value={newAppt.amount === 0 ? "" : newAppt.amount} onChange={(e) => { amountTypedRef.current = true; setNewAppt({ ...newAppt, amount: e.target.value === "" ? 0 : Number(e.target.value) }); }} className="h-10" />
              </div>
            </div>
            <div className="rounded-xl border border-border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox id="counter-paid" checked={countersPaid && newAppt.amount > 0} disabled={newAppt.amount <= 0} onCheckedChange={(v) => setCountersPaid(v === true)} />
                <Label htmlFor="counter-paid" className="text-sm font-normal cursor-pointer">Payment received at the counter</Label>
              </div>
              {countersPaid && newAppt.amount > 0 && (
                <PaymentCollectFields
                  idPrefix="new-appt"
                  method={payMethod}
                  reference={payRef}
                  onMethodChange={(m) => { setPayMethod(m); setPayRef(""); }}
                  onReferenceChange={setPayRef}
                  error={submitAttempted && methodNeedsReference(payMethod) ? paymentReferenceError(payMethod, payRef) : null}
                />
              )}
            </div>
            <Collapsible open={vitalsOpen} onOpenChange={setVitalsOpen} className="rounded-xl border border-border">
              <CollapsibleTrigger className="flex w-full items-center justify-between px-3 py-2.5 text-sm font-medium text-foreground">
                Vitals (optional)
                <ChevronDown className={`h-4 w-4 transition-transform ${vitalsOpen ? "rotate-180" : ""}`} aria-hidden />
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pb-3">
                <VitalsFormFields
                  idPrefix="new-appt-vitals"
                  values={vitals}
                  errors={validateVitalsForm({ ...vitals, weight: "" })}
                  omit={["weight"]}
                  onChange={(k, v) => setVitals((prev) => ({ ...prev, [k]: v }))}
                />
              </CollapsibleContent>
            </Collapsible>
            <Button onClick={() => addAppointment()} disabled={writeDisabled || adding || (isMulti && !newPractitionerId)} className="w-full h-10 bg-royal hover:bg-royal/90">{adding ? "Adding…" : "Add Appointment"}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Occupied-slot notice */}
      <AlertDialog open={!!slotConflict} onOpenChange={(o) => !o && setSlotConflict(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-warning/15">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 text-warning"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            </div>
            <AlertDialogTitle className="text-center">Time Slot Already Booked</AlertDialogTitle>
            <AlertDialogDescription className="text-center">
              This time slot ({slotConflict?.time}) already has an appointment scheduled. Please choose another time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => setSlotConflict(null)}
              className="bg-warning text-warning-foreground hover:bg-warning/90"
            >
              Choose Another Time
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default memo(NewAppointmentDialog);
