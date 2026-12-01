import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePlanAccess } from "@/hooks/usePlanAccess";
import { CalendarCheck, Plus, Search, Filter, Clock, User, Phone, Video, Calendar as CalendarIcon, MoreVertical, ListChecks, Users } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/phone-input";
import { AmountInput } from "@/components/ui/amount-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { format, isSameDay, parseISO } from "date-fns";
import { isValidIndianPhone, normalizeIndianPhone, phoneErrorMessage } from "@/lib/phone";
import LiveQueue from "./LiveQueue";
import { clinicToday, isUnpaid, nextBookableTime, queueErrorMessage } from "@/lib/queue";
import { PaymentCollectDialog, PaymentCollectFields } from "./PaymentCollect";
import PatientVitalsFields from "./PatientVitalsFields";
import { methodNeedsReference, paymentDbErrorMessage, paymentMethodLabel, paymentReferenceError, paymentReferenceToStore } from "@/lib/paymentDetails";
import { nameError, parseWeight, vitalsErrors } from "@/lib/patientIntake";
import { generateBookingToken } from "@/lib/bookingToken";
import VideoConsultationCard from "@/components/VideoConsultationCard";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import PaginationBar, { PAGE_SIZE } from "@/components/shared/PaginationBar";
import DateFilter from "@/components/shared/DateFilter";
import { CLICKABLE_ROW_CLASSES, clickableRowProps, stopRowClick } from "@/lib/clickableRow";
import BulkSelectionBar from "./BulkSelectionBar";
import { defaultAppointmentAmount } from "@/lib/appointmentAmount";
import { appointmentSerialNumber } from "@/lib/appointmentList";
import { usePractitioners } from "@/hooks/usePractitioners";
import PractitionerSelect, { ALL_DOCTORS } from "./PractitionerSelect";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { useSlotAvailability } from "@/hooks/useSlotAvailability";
import { staffSlotsFor } from "@/lib/practitioners/staffSlots";
import type { HoursRow } from "@/lib/practitioners/hours";
import { formatWorkingWindows, withinWorkingWindows } from "@/lib/workingWindows";

// Escapes characters that would otherwise break PostgREST's .or() filter
// string syntax (commas/parens are filter-list separators, % and _ are
// ilike wildcards) when a raw search term is interpolated into it.
const sanitizeSearchTerm = (term: string) => term.replace(/[,()%_]/g, " ").trim();

type Appointment = {
  id: string; patient_name: string; patient_phone: string; patient_age: number | null;
  patient_gender: string | null; patient_email: string | null; service_name: string; appointment_type: string;
  date: string; time_slot: string | null; status: string; payment_status: string;
  amount: number; token_number: string | null; chief_complaint: string | null; notes: string | null;
  reschedule_count?: number | null;
  queue_number?: number | null;
  payment_method?: string | null;
  payment_gateway?: string | null;
  payment_reference?: string | null;
  patient_weight?: number | null;
  zoom_meeting_id?: string | null;
  zoom_join_url?: string | null;
  practitioner_id?: string | null;
};

const paymentLabel = (a: { payment_status: string; payment_method?: string | null; payment_gateway?: string | null }) => {
  switch (a.payment_status) {
    case "paid": return a.payment_method || a.payment_gateway ? `Paid · ${paymentMethodLabel(a.payment_method, a.payment_gateway)}` : "Paid";
    case "pay_at_clinic": return "Due at clinic";
    case "refunded": return "Refunded";
    default: return "Unpaid";
  }
};

const statusConfig: Record<string, { bg: string; dot: string; label: string }> = {
  pending: { bg: "bg-warning/10 text-warning border-l-warning", dot: "bg-warning", label: "Pending" },
  completed: { bg: "bg-royal/10 text-royal border-l-royal", dot: "bg-royal", label: "Completed" },
  cancelled: { bg: "bg-destructive/10 text-destructive border-l-destructive", dot: "bg-destructive", label: "Cancelled" },
  no_show: { bg: "bg-muted text-muted-foreground border-l-muted-foreground", dot: "bg-muted-foreground", label: "No Show" },
};

// Every status can be corrected to any other status (no permanent lock) — a
// doctor can fix a mis-click (e.g. Completed when it should've been No Show)
// at any time. Statuses below are "final" only in the sense that leaving one
// asks for confirmation first, since Completed already has an invoice/revenue
// entry generated for it (see ensureInvoiceForAppointment). Decision: status
// correction only ever updates the appointment row itself — an invoice already
// generated at completion time is intentionally left untouched (historical
// fact), matching how invoices already survive appointment deletion.
const FINAL_STATUSES = new Set(["completed", "no_show", "cancelled"]);
const STATUS_ACTIONS: Record<string, { label: string; tone: string; requiresCancelPermission?: boolean }> = {
  pending: { label: "Reopen as Pending", tone: "bg-warning text-warning-foreground hover:bg-warning/90" },
  completed: { label: "Complete", tone: "bg-royal text-white hover:bg-royal/90" },
  no_show: { label: "No Show", tone: "bg-muted-foreground text-white hover:bg-muted-foreground/90" },
  cancelled: { label: "Cancel", tone: "bg-destructive text-white hover:bg-destructive/90", requiresCancelPermission: true },
};

const AppointmentsPage = () => {
  const navigate = useNavigate();
  const { profile, isStaff, can, role, myPractitionerId } = useProfile();
  // Multi-doctor clinics only: everything below that reads `isMulti` is invisible to a
  // single-doctor clinic, which renders and requests exactly what it did before.
  const { isMulti, bookable, byId, primary } = usePractitioners();
  const [searchParams] = useSearchParams();
  const [doctorFilterState, setDoctorFilter] = useState<string>(ALL_DOCTORS);
  // A doctor login without "see all doctors" is locked to their own appointments: no "All doctors"
  // item, filter pinned to their own id. This is a CONVENIENCE view, not a privacy boundary:
  // appointments are clinic-visible by design and the database does not restrict them (only
  // clinical records are restricted per doctor).
  // Doctor logins cannot create or move bookings (the database raises DOCTOR_LOGIN_FORBIDDEN).
  const isDoctorLogin = role === "doctor";
  const ownOnly = role === "doctor" && !!myPractitionerId && !can("appointments.all_doctors");
  const doctorFilter = ownOnly && isMulti ? myPractitionerId! : doctorFilterState;
  const practitionerFilter = isMulti && doctorFilter !== ALL_DOCTORS ? doctorFilter : null;
  const isBookableId = (id: string | null | undefined): id is string => !!id && bookable.some((p) => p.id === id);
  const { nearCap, appointmentsUsed, appointmentsCap } = usePlanAccess();
  const { accessLevel: trialAccessLevel } = useTrialStatus();
  const writeDisabled = trialAccessLevel === "grace";
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 350);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [statusCounts, setStatusCounts] = useState({ total: 0, pending: 0, completed: 0, cancelled: 0 });
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [showNew, setShowNew] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [dateFilterActive, setDateFilterActive] = useState(true);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [datesWithAppointments, setDatesWithAppointments] = useState<Set<string>>(new Set());
  const blankNewAppt = () => ({
    patient_name: "", patient_phone: "", service_name: "", appointment_type: "clinic",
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
  // ?tab=queue (e.g. from the dashboard) opens straight on the live queue.
  const [view, setView] = useState<"list" | "queue">(() => (searchParams.get("tab") === "queue" ? "queue" : "list"));
  const [newPractitionerId, setNewPractitionerId] = useState<string | null>(null);
  const handleNewOpenChange = (open: boolean) => {
    setShowNew(open);
    if (open) {
      const blank = blankNewAppt();
      autoTimeRef.current = blank.time_slot;
      setNewAppt(blank); setCountersPaid(true); setPayMethod("cash"); setPayRef(""); setSubmitAttempted(false);
      // Default to the doctor being filtered on, else the logged-in doctor; otherwise the
      // front desk must choose.
      setNewPractitionerId(isBookableId(practitionerFilter) ? practitionerFilter : isBookableId(myPractitionerId) ? myPractitionerId : null);
    }
  };
  const [rescheduling, setRescheduling] = useState<Appointment | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [rescheduleForm, setRescheduleForm] = useState<{ date: string; time_slot: string; practitioner_id: string | null }>({ date: "", time_slot: "", practitioner_id: null });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkConfirmText, setBulkConfirmText] = useState("");
  const [viewing, setViewing] = useState<Appointment | null>(null);
  const [slotConflict, setSlotConflict] = useState<{ time: string } | null>(null);
  const [confirmingChange, setConfirmingChange] = useState<{ appointment: Appointment; nextStatus: string } | null>(null);

  // Keep detail view in sync with the latest data after mutations
  useEffect(() => {
    if (!viewing) return;
    const fresh = appointments.find((a) => a.id === viewing.id);
    if (fresh && fresh !== viewing) setViewing(fresh);
    // The row left this list (e.g. filtered out after a status change): don't leave a
    // stale sheet with buttons that act on old data.
    if (!fresh) setViewing(null);
  }, [appointments]);

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const clearSelection = () => setSelectedIds(new Set());
  const bulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    const { error } = await supabase.from("appointments").delete().in("id", ids);
    if (error) { toast.error("Could not delete appointments"); return; }
    toast.success(`${ids.length} appointment${ids.length === 1 ? "" : "s"} deleted`);
    setBulkDeleteOpen(false);
    setBulkConfirmText("");
    clearSelection();
    load();
  };

  // Overdue appointments (never-called -> no-show, called-but-never-closed -> completed)
  // are closed by the nightly expire_overdue_appointments() job on the server. The page
  // used to do it from whichever browser opened it, using that browser's clock, which
  // could flip a patient who was still waiting to "no show".

  const load = async () => {
    if (!profile) return;
    const seq = ++loadSeq.current;
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let q = supabase.from("appointments").select("*", { count: "exact" }).eq("doctor_id", profile.id);
    // "Pending" means pending OR confirmed, matching the Pending summary tile.
    if (statusFilter === "pending") q = q.in("status", ["pending", "confirmed"] as any);
    else if (statusFilter !== "all") q = q.eq("status", statusFilter as any);
    if (typeFilter !== "all") q = q.eq("appointment_type", typeFilter as any);
    if (practitionerFilter) q = q.eq("practitioner_id", practitionerFilter);
    if (dateFilterActive) q = q.eq("date", format(selectedDate, "yyyy-MM-dd"));
    const term = sanitizeSearchTerm(debouncedSearch);
    if (term) q = q.or(`patient_name.ilike.%${term}%,service_name.ilike.%${term}%`);
    q = q
      .order("date", { ascending: true })
      .order("sort_time", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id")
      .range(from, to);
    const { data, count, error } = await q;
    // A slower, older response must not overwrite a newer one.
    if (seq !== loadSeq.current) return;
    if (error) { console.error("Appointments load failed:", error.message); return; }
    setAppointments((data || []) as Appointment[]);
    setTotalCount(count ?? 0);
  };
  // The realtime listener is created once; it must always call the CURRENT load
  // (current page, filter and date), not the first render's.
  const loadRef = useRef<() => Promise<void>>(async () => {});
  loadRef.current = load;
  const loadSeq = useRef(0);

  const loadStatusCountsRef = useRef<() => Promise<void>>(async () => {});
  const loadDatesRef = useRef<() => Promise<void>>(async () => {});
  const countsSeq = useRef(0);
  const loadStatusCounts = async () => {
    if (!profile) return;
    const seq = ++countsSeq.current;
    const base = () => {
      let q = supabase.from("appointments").select("*", { count: "exact", head: true }).eq("doctor_id", profile.id);
      if (practitionerFilter) q = q.eq("practitioner_id", practitionerFilter);
      if (dateFilterActive) q = q.eq("date", format(selectedDate, "yyyy-MM-dd"));
      return q;
    };
    const results = await Promise.all([
      base(),
      base().in("status", ["pending", "confirmed"]),
      base().eq("status", "completed"),
      base().eq("status", "cancelled"),
    ]);
    // A newer request already answered, or one failed: keep the numbers on screen rather
    // than showing zeros.
    if (seq !== countsSeq.current || results.some((r) => r.error)) return;
    const [total, pending, completed, cancelled] = results.map((r) => r.count ?? 0);
    setStatusCounts({ total, pending, completed, cancelled });
  };

  // Reset to page 1 whenever the result set changes shape underneath the pager.
  useEffect(() => { setPage(1); }, [statusFilter, typeFilter, selectedDate, dateFilterActive, debouncedSearch, practitionerFilter]);

  useEffect(() => { load(); }, [profile, statusFilter, typeFilter, selectedDate, dateFilterActive, debouncedSearch, page, practitionerFilter]);
  useEffect(() => { clearSelection(); }, [debouncedSearch, statusFilter, typeFilter, dateFilterActive, selectedDate, page, view, practitionerFilter]);
  loadStatusCountsRef.current = loadStatusCounts;
  useEffect(() => { loadStatusCounts(); }, [profile, selectedDate, dateFilterActive, practitionerFilter]);

  // If the current page no longer exists (e.g. after deleting the last row
  // on it), step back to the last valid page.
  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    if (page > totalPages) setPage(totalPages);
  }, [totalCount, page]);

  // Load distinct dates that have any appointments (for calendar dot indicators)
  const loadDatesWithAppointments = async () => {
    if (!profile) return;
    // Page through the dates: a single select stops at 1000 rows and would hide the rest.
    const dates = new Set<string>();
    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase
        .from("appointments").select("date").eq("doctor_id", profile.id).range(start, start + 999);
      if (error || !data) break;
      data.forEach((r: any) => dates.add(r.date));
      if (data.length < 1000) break;
    }
    setDatesWithAppointments(dates);
  };
  loadDatesRef.current = loadDatesWithAppointments;

  useEffect(() => { loadDatesWithAppointments(); }, [profile]);

  const viewRef = useRef(view);
  viewRef.current = view;
  const prevView = useRef(view);
  useEffect(() => {
    // Coming back from the queue tab: the list was not refreshed while it was hidden.
    if (prevView.current === "queue" && view === "list") { loadRef.current(); loadStatusCountsRef.current(); }
    prevView.current = view;
  }, [view]);

  useEffect(() => {
    if (!profile) return;
    let listTimer: ReturnType<typeof setTimeout> | undefined;
    let datesTimer: ReturnType<typeof setTimeout> | undefined;
    const onChange = () => {
      // One staff action fires several row events: coalesce them into one reload. The queue
      // tab has its own live view, so the list is not refetched behind it.
      clearTimeout(listTimer);
      listTimer = setTimeout(() => {
        if (viewRef.current === "queue") return;
        loadRef.current();
        loadStatusCountsRef.current();
      }, 300);
      // The calendar dots page through every appointment date, so refresh them at most
      // every few seconds instead of once per event.
      if (!datesTimer) datesTimer = setTimeout(() => { datesTimer = undefined; loadDatesRef.current(); }, 4000);
    };
    const channel = supabase.channel("appointments-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments", filter: `doctor_id=eq.${profile.id}` }, onChange)
      .subscribe();
    return () => {
      clearTimeout(listTimer);
      clearTimeout(datesTimer);
      supabase.removeChannel(channel);
    };
  }, [profile]);

  // BUG-014: status can be changed at any time. The patient record, the visit count and
  // the invoice are handled by the database when an appointment becomes completed
  // (sync_appointment_patient / invoice_on_appointment_billable), so the same result
  // follows whichever screen changes the status, and a double click cannot count twice.
  const syncZoom = async (appointmentId: string, action: "update" | "delete") => {
    try {
      const { error } = await supabase.functions.invoke("create-zoom-meeting", {
        body: { appointment_id: appointmentId, action },
      });
      if (error) toast.warning("The Zoom meeting could not be updated. Please check it in Zoom.");
    } catch (e) {
      console.warn(`Zoom ${action} sync failed`, e);
    }
  };

  const statusBusy = useRef(false);
  const updateStatus = async (id: string, status: string) => {
    if (statusBusy.current) return;
    statusBusy.current = true;
    try {
      const current = appointments.find((a) => a.id === id);
      // .select() so a row the policies silently refused to touch shows up as "0 rows".
      const { data, error } = await supabase.from("appointments").update({ status: status as any }).eq("id", id).select("id");
      if (error || !data || data.length === 0) {
        toast.error(error?.message?.includes("Not authorized") ? "You don't have permission to change this appointment." : "Could not update the appointment.");
        load();
        return;
      }
      // Delete Zoom meeting if the appointment is cancelled or a no-show.
      if ((status === "cancelled" || status === "no_show") && current?.zoom_meeting_id) {
        await syncZoom(id, "delete");
      }
      await load();
      toast.success(`Marked ${status.replace("_", " ")}`);
    } finally {
      statusBusy.current = false;
    }
  };

  const markPaid = async (id: string, method: string, reference: string | null): Promise<boolean> => {
    const { data, error } = await (supabase as any).rpc("queue_action", {
      _action: "mark_paid", _appointment_id: id, _payment_method: method, _payment_reference: reference,
    });
    if (error || !data?.ok) { toast.error(queueErrorMessage(data?.error)); return false; }
    toast.success("Payment recorded");
    load();
    return true;
  };

  // An invoice exists only for money actually received, so finishing a visit that has not
  // been paid asks how it was paid (or lets the doctor bill later).
  const [payPrompt, setPayPrompt] = useState<Appointment | null>(null);
  const completeWithPayment = async (method: string | null, reference: string | null = null) => {
    if (!payPrompt) return;
    const target = payPrompt;
    setPayPrompt(null);
    if (method && !(await markPaid(target.id, method, reference))) return;
    await updateStatus(target.id, "completed");
  };

  // "Collect payment" from the appointment detail panel.
  const [collectFor, setCollectFor] = useState<Appointment | null>(null);

  // Shared by both the card kebab menu and the detail panel so the two
  // entry points never diverge — both list every other valid status as an
  // available action, filtered to what this user is allowed to do.
  const getStatusOptions = (currentStatus: string) =>
    Object.keys(STATUS_ACTIONS)
      .filter((s) => s !== currentStatus)
      .filter((s) => (STATUS_ACTIONS[s].requiresCancelPermission ? (can("appointments.edit") || can("appointments.cancel")) : can("appointments.edit")))
      .map((s) => ({ next: s, ...STATUS_ACTIONS[s] }));

  // Same rule the detail panel used to gate its own Reschedule button —
  // now it only drives the kebab menu's Reschedule item.
  const canReschedule = (a: Appointment) =>
    a.status !== "completed" && a.status !== "cancelled" && can("appointments.edit");

  // Leaving a final state needs a confirmation step since Completed already
  // has an invoice generated for it (see FINAL_STATUSES comment above).
  const requestStatusChange = (appt: Appointment, nextStatus: string) => {
    if (FINAL_STATUSES.has(appt.status)) {
      setConfirmingChange({ appointment: appt, nextStatus });
    } else if (nextStatus === "completed" && isUnpaid(appt)) {
      setPayPrompt(appt);
    } else {
      updateStatus(appt.id, nextStatus);
    }
  };

  const deleteAppointment = async (id: string) => {
    const current = appointments.find((a) => a.id === id);
    if (current?.zoom_meeting_id) {
      await syncZoom(id, "delete");
    }
    const { error } = await supabase.from("appointments").delete().eq("id", id);
    if (error) { toast.error("Could not delete appointment"); return; }
    toast.success("Appointment deleted");
    load();
  };

  const openReschedule = (a: Appointment) => {
    setRescheduling(a);
    setRescheduleForm({ date: a.date, time_slot: a.time_slot ?? "", practitioner_id: a.practitioner_id ?? null });
  };

  // The database refuses a same-day change of doctor outside the queue (USE_QUEUE_TRANSFER),
  // so the dialog says so up front instead of failing on Save.
  const rescheduleDoctorChanged = isMulti && !!rescheduling && rescheduleForm.practitioner_id !== (rescheduling.practitioner_id ?? null);
  const rescheduleNeedsTransfer = rescheduleDoctorChanged && rescheduleForm.date === clinicToday();

  const submitReschedule = async () => {
    if (!rescheduling) return;
    if (!rescheduleForm.time_slot) { toast.error("Please select a time slot"); return; }
    if (rescheduleNeedsTransfer) { toast.error(practitionerErrorMessage("USE_QUEUE_TRANSFER")); return; }
    const { error } = await supabase.from("appointments").update({
      date: rescheduleForm.date, time_slot: rescheduleForm.time_slot,
      ...(isMulti && !isDoctorLogin && rescheduleForm.practitioner_id ? { practitioner_id: rescheduleForm.practitioner_id } : {}),
      reschedule_count: (rescheduling.reschedule_count ?? 0) + 1,
    } as any).eq("id", rescheduling.id);
    if (error) {
      toast.error(error.message.includes("SLOT_FULL") ? "That slot is full." : practitionerErrorMessage(error.message) ?? "Could not reschedule.");
      return;
    }
    // Keep Zoom in sync when the underlying appointment moves.
    if (rescheduling.zoom_meeting_id) {
      await syncZoom(rescheduling.id, "update");
    }
    setRescheduling(null);
    load();
    toast.success("Appointment rescheduled");
  };


  const addAppointment = async () => {
    if (!profile || adding) return;
    setSubmitAttempted(true);
    const nameProblem = nameError(newAppt.patient_name);
    if (nameProblem) { toast.error(nameProblem); return; }
    if (!newAppt.patient_phone.trim()) { toast.error("Phone number is required"); return; }
    if (!isValidIndianPhone(newAppt.patient_phone)) { toast.error(phoneErrorMessage); return; }
    if (!newAppt.service_name.trim()) { toast.error("Service is required"); return; }
    const vitalsProblem = Object.values(vitalsErrors({ age: newAppt.patient_age, gender: newAppt.patient_gender, weight: newAppt.patient_weight }))[0];
    if (vitalsProblem) { toast.error(vitalsProblem); return; }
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
        doctor_id: profile.id, ...practitionerPatch, ...rest, time_slot: slotTime, service_name: rest.service_name.trim(),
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
      load();
      toast.success("Appointment added");
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  };


  // Search, status and date filtering now happen server-side in load(), so
  // the current page's rows are already the filtered/paginated result set.
  const filtered = appointments;
  const allOnPageSelected = filtered.length > 0 && selectedIds.size === filtered.length;
  const selectAllOnPage = () => {
    if (allOnPageSelected) clearSelection();
    else setSelectedIds(new Set(filtered.map((a) => a.id)));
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

  const todayStr = clinicToday();
  const slotPlan = hoursState.status === "loading"
    ? { slots: [] as string[], mode: "loading" as const, windows: [] as [string, string][] }
    : staffSlotsFor({
        // A failed load behaves as "no hours configured": the old list, nothing regresses.
        rows: hoursState.rows,
        date: newAppt.date,
        isMulti,
        practitionerId: newPractitionerId,
        primaryId: primary?.id ?? null,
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
    const setAuto = (t: string) => {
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
    <div
      className={`max-w-6xl mx-auto space-y-5 transition-[padding] duration-150 ${
        selectedIds.size > 0 ? "pb-[calc(10rem+env(safe-area-inset-bottom))] sm:pb-0" : ""
      }`}
    >
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
          <CalendarCheck className="h-6 w-6 text-royal" /> Appointments
        </h1>
        {can("appointments.create") && !isDoctorLogin && (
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
              <div className="space-y-1.5">
                <Label htmlFor="new-appt-service">Service *</Label>
                <Input id="new-appt-service" maxLength={100} value={newAppt.service_name} onChange={(e) => setNewAppt({ ...newAppt, service_name: e.target.value })} placeholder="e.g. Clinic Visit" aria-invalid={submitAttempted && !newAppt.service_name.trim()} className="h-10" />
                {submitAttempted && !newAppt.service_name.trim() && (
                  <p className="text-[11px] text-destructive">Service is required</p>
                )}
              </div>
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
                  {slotPlan.mode === "hours" && slotPlan.windows.length > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      Working hours: {formatWorkingWindows(slotPlan.windows)}
                      {!withinWorkingWindows(newAppt.time_slot, slotPlan.windows) && newAppt.time_slot ? " · this time is outside them, which is fine." : ""}
                    </p>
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
                  <AmountInput placeholder="0" value={newAppt.amount === 0 ? "" : newAppt.amount} onChange={(e) => setNewAppt({ ...newAppt, amount: e.target.value === "" ? 0 : Number(e.target.value) })} className="h-10" />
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
              <Button onClick={() => addAppointment()} disabled={writeDisabled || adding || (isMulti && !newPractitionerId)} className="w-full h-10 bg-royal hover:bg-royal/90">{adding ? "Adding…" : "Add Appointment"}</Button>
            </div>
          </DialogContent>
        </Dialog>
        )}
      </div>

      <div className="inline-flex rounded-lg border border-border p-0.5 bg-secondary/50" role="group" aria-label="Appointments view">
        <Button aria-pressed={view === "list"} size="sm" variant={view === "list" ? "default" : "ghost"} className={`h-8 ${view === "list" ? "bg-royal hover:bg-royal/90" : ""}`} onClick={() => setView("list")}>
          <ListChecks className="h-4 w-4 mr-1" /> All appointments
        </Button>
        <Button aria-pressed={view === "queue"} size="sm" variant={view === "queue" ? "default" : "ghost"} className={`h-8 ${view === "queue" ? "bg-royal hover:bg-royal/90" : ""}`} onClick={() => setView("queue")}>
          <Users className="h-4 w-4 mr-1" /> Live queue
        </Button>
      </div>

      {view === "queue" && profile && (
        <LiveQueue doctorId={profile.id} doctorSlug={(profile as any).slug} canAct={can("appointments.edit")} writeDisabled={writeDisabled} />
      )}

      {view === "list" && (<>
      {nearCap && (
        <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm text-foreground">
            You've used <strong>{appointmentsUsed}/{appointmentsCap}</strong> appointments this month — upgrade to Premium for unlimited.
          </p>
          <Button variant="outline" size="sm" onClick={() => navigate("/admin/settings?tab=subscription")} className="border-warning/40 text-foreground hover:bg-warning/20">
            Upgrade Plan
          </Button>
        </div>
      )}

      <DateFilter
        selectedDate={selectedDate}
        dateFilterActive={dateFilterActive}
        calendarOpen={calendarOpen}
        onCalendarOpenChange={setCalendarOpen}
        onDateChange={(date) => { setSelectedDate(date); setDateFilterActive(true); setCalendarOpen(false); }}
        onClear={() => setDateFilterActive(false)}
        datesWithRecords={datesWithAppointments}
        activeLabel="Showing"
        inactiveLabel="Showing all upcoming appointments"
      />


      {/* Status Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: "Total", count: statusCounts.total, color: "text-foreground", bg: "bg-secondary" },
          { label: "Pending", count: statusCounts.pending, color: "text-warning", bg: "bg-warning/10" },
          { label: "Completed", count: statusCounts.completed, color: "text-royal", bg: "bg-royal/10" },
          { label: "Cancelled", count: statusCounts.cancelled, color: "text-destructive", bg: "bg-destructive/10" },
        ].map(s => (
          <div key={s.label} className={`${s.bg} rounded-xl p-3 text-center`}>
            <div className={`font-heading font-bold text-xl ${s.color}`}>{s.count}</div>
            <div className="text-[11px] text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9 h-10" placeholder="Search patient or service..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44 h-10"><Filter className="h-4 w-4 mr-1" /><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>

            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
            <SelectItem value="no_show">No Show</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-44 h-10" aria-label="Appointment type"><Filter className="h-4 w-4 mr-1" /><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            <SelectItem value="clinic">Clinic Visit</SelectItem>
            <SelectItem value="online">Online</SelectItem>
          </SelectContent>
        </Select>
        {isMulti && (
          <PractitionerSelect allowAll={!ownOnly} disabled={ownOnly} value={doctorFilter} onChange={setDoctorFilter} className="w-full sm:w-52" aria-label="Doctor filter" />
        )}
      </div>

      {filtered.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground">
            {selectedIds.size > 0 ? (
              <span>{selectedIds.size} of {filtered.length} selected on this page</span>
            ) : (
              <span>{totalCount} appointment{totalCount === 1 ? "" : "s"}{totalCount > filtered.length ? ` · page ${page}` : ""}</span>
            )}
          </div>
        </div>
      )}

      {/* Appointment Cards */}
      {filtered.length === 0 ? (
        <Card className="border-border/60 shadow-none">
          <CardContent className="py-16 text-center">
            <CalendarCheck className="h-12 w-12 text-royal/20 mx-auto mb-3" />
            <p className="text-muted-foreground font-medium">No appointments found</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Try adjusting your filters or add a new appointment</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Table — tablet/desktop, same styling as the Patients table */}
          <Card className="hidden md:block border-border/60 shadow-none overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-secondary/60 border-b border-border">
                  <tr className="text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    {!isStaff && (
                      <th className="pl-4 pr-2 py-3 w-10">
                        <Checkbox
                          checked={selectedIds.size === 0 ? false : allOnPageSelected ? true : "indeterminate"}
                          onCheckedChange={selectAllOnPage}
                          aria-label="Select all appointments on this page"
                          className="h-5 w-5 rounded"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 w-10">#</th>
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Booking</th>
                    <th className="px-4 py-3 whitespace-nowrap">Date</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3 w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((a, index) => {
                    const sc = statusConfig[a.status] || statusConfig.pending;
                    const isSelected = selectedIds.has(a.id);
                    const serialNumber = appointmentSerialNumber(index, page, PAGE_SIZE);
                    return (
                      <tr
                        key={a.id}
                        {...clickableRowProps(() => setViewing(a), `View appointment for ${a.patient_name}`)}
                        className={`border-b border-border/60 last:border-0 transition-colors ${CLICKABLE_ROW_CLASSES} ${
                          isSelected ? "bg-royal/5" : ""
                        }`}
                      >
                        {!isStaff && (
                          <td className="pl-4 pr-2 py-3 w-10" onClick={stopRowClick}>
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={() => toggleSelected(a.id)}
                              aria-label={`Select appointment for ${a.patient_name}`}
                              className="h-5 w-5 rounded"
                            />
                          </td>
                        )}
                        <td className="px-4 py-3 text-xs font-semibold text-muted-foreground" aria-label={`Appointment ${serialNumber}`}>
                          #{serialNumber}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-royal/10 flex items-center justify-center text-sm font-bold text-royal flex-shrink-0">
                              {a.patient_name?.charAt(0)?.toUpperCase() || "P"}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground truncate block">
                                  {a.patient_name}
                                </span>
                              </div>
                              <div className="text-xs text-muted-foreground truncate">{a.service_name}</div>
                              {isMulti && byId(a.practitioner_id) && (
                                <Badge variant="outline" className="mt-0.5 text-[10px] font-normal text-muted-foreground">{byId(a.practitioner_id)!.display_name}</Badge>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                          <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{a.time_slot ? a.time_slot.slice(0, 5) : "Walk-in"}</span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">{a.date}</td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className={`text-[10px] capitalize ${a.appointment_type === "clinic" ? "bg-royal/10 text-royal border-royal/20" : "bg-teal/10 text-teal border-teal/20"}`}>
                            {a.appointment_type}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className={`text-[10px] capitalize ${sc.bg}`}>{sc.label}</Badge>
                        </td>
                        <td className="px-4 py-3 font-semibold text-foreground whitespace-nowrap">₹{a.amount}</td>
                        <td className="px-4 py-3 w-10" onClick={stopRowClick}>
                          {(getStatusOptions(a.status).length > 0 || canReschedule(a)) && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-label={`Actions for ${a.patient_name}`}
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {canReschedule(a) && (
                                  <DropdownMenuItem onClick={() => openReschedule(a)}>
                                    Reschedule
                                  </DropdownMenuItem>
                                )}
                                {canReschedule(a) && getStatusOptions(a.status).length > 0 && <DropdownMenuSeparator />}
                                {getStatusOptions(a.status).map((o) => (
                                  <DropdownMenuItem key={o.next} onClick={() => requestStatusChange(a, o.next)}>
                                    {o.label}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Cards — mobile */}
          <div className="md:hidden space-y-2">
            {filtered.map((a, index) => {
              const sc = statusConfig[a.status] || statusConfig.pending;
              const isSelected = selectedIds.has(a.id);
              const serialNumber = appointmentSerialNumber(index, page, PAGE_SIZE);
              return (
                <Card
                  key={a.id}
                  {...clickableRowProps(() => setViewing(a), `View appointment for ${a.patient_name}`)}
                  className={`relative border-border/60 shadow-none transition-all ${CLICKABLE_ROW_CLASSES} ${
                    isSelected ? "bg-royal/5" : ""
                  }`}
                >
                  <CardContent className="p-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="w-6 text-center text-xs font-semibold text-muted-foreground" aria-label={`Appointment ${serialNumber}`}>
                          #{serialNumber}
                        </span>
                        {!isStaff && (
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => toggleSelected(a.id)}
                            onClick={stopRowClick}
                            aria-label={`Select appointment for ${a.patient_name}`}
                            className="h-5 w-5 rounded"
                          />
                        )}
                        <div className="w-10 h-10 rounded-full bg-royal/10 flex items-center justify-center text-sm font-bold text-royal flex-shrink-0">
                          {a.patient_name?.charAt(0)?.toUpperCase() || "P"}
                        </div>
                        <div>
                          <div className="font-medium text-foreground flex items-center gap-2">
                            {a.patient_name}
                          </div>
                          <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                            <span>{a.service_name}</span>
                            <span>·</span>
                            <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{a.time_slot ? a.time_slot.slice(0, 5) : "Walk-in"}</span>
                            <span>·</span>
                            <span>{a.date}</span>
                            {isMulti && byId(a.practitioner_id) && (
                              <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">{byId(a.practitioner_id)!.display_name}</Badge>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className={`text-[10px] capitalize ${a.appointment_type === "clinic" ? "bg-royal/10 text-royal border-royal/20" : "bg-teal/10 text-teal border-teal/20"}`}>
                          {a.appointment_type}
                        </Badge>
                        <Badge variant="outline" className={`text-[10px] capitalize ${sc.bg}`}>{sc.label}</Badge>
                        {(a.reschedule_count ?? 0) > 0 && (
                          <Badge variant="outline" className="text-[10px] bg-warning/10 text-warning border-warning/30">
                            Rescheduled ({a.reschedule_count})
                          </Badge>
                        )}
                        {a.appointment_type === "online" && a.status !== "cancelled" && a.status !== "completed" && (
                          <Badge variant="outline" className="text-[10px] bg-teal/10 text-teal border-teal/20">
                            <Video className="h-3 w-3 mr-1" /> Video call
                          </Badge>
                        )}
                        <span className="font-semibold text-sm text-foreground">₹{a.amount}</span>
                        {(getStatusOptions(a.status).length > 0 || canReschedule(a)) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={stopRowClick}
                                aria-label={`Actions for ${a.patient_name}`}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" onClick={stopRowClick}>
                              {canReschedule(a) && (
                                <DropdownMenuItem onClick={() => openReschedule(a)}>
                                  Reschedule
                                </DropdownMenuItem>
                              )}
                              {canReschedule(a) && getStatusOptions(a.status).length > 0 && <DropdownMenuSeparator />}
                              {getStatusOptions(a.status).map((o) => (
                                <DropdownMenuItem key={o.next} onClick={() => requestStatusChange(a, o.next)}>
                                  {o.label}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {filtered.length > 0 && (
        <PaginationBar page={page} totalCount={totalCount} onPageChange={setPage} />
      )}
      </>)}

      {/* Appointment Detail Sheet */}
      <Sheet open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          {viewing && (() => {
            const sc = statusConfig[viewing.status] || statusConfig.pending;
            const options = getStatusOptions(viewing.status);
            return (
              <>
                <SheetHeader>
                  <div className="flex items-center gap-4 mt-2">
                    <div className="w-16 h-16 rounded-full bg-royal/10 flex items-center justify-center text-2xl font-bold text-royal">
                      {viewing.patient_name?.charAt(0)?.toUpperCase() || "P"}
                    </div>
                    <div className="min-w-0">
                      <SheetTitle className="text-primary text-lg truncate">{viewing.patient_name}</SheetTitle>
                      <p className="text-sm text-muted-foreground flex items-center gap-2 flex-wrap">
                        {viewing.patient_phone ? (
                          <a href={`tel:${viewing.patient_phone}`} className="flex items-center gap-1 hover:text-royal transition-colors">
                            <Phone className="h-3 w-3" /> {viewing.patient_phone}
                          </a>
                        ) : (
                          <span className="flex items-center gap-1"><Phone className="h-3 w-3" /> —</span>
                        )}
                      </p>
                    </div>
                  </div>
                </SheetHeader>
                <div className="mt-6 space-y-6">
                  {/* Status */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground uppercase tracking-wide">Current status</span>
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${sc.bg}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
                        {sc.label}
                      </span>
                    </div>
                    {options.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {options.map((o) => (
                          <Button
                            key={o.next}
                            size="sm"
                            className={`h-9 text-xs ${o.tone}`}
                            onClick={() => requestStatusChange(viewing, o.next)}
                          >
                            {o.label}
                          </Button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">You don't have permission to change this appointment's status.</p>
                    )}
                  </div>

                  {/* Details */}
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { label: "Date", value: viewing.date },
                      { label: "Time", value: viewing.time_slot ? viewing.time_slot.slice(0, 5) : "Walk-in" },
                      ...(isMulti && byId(viewing.practitioner_id) ? [{ label: "Doctor", value: byId(viewing.practitioner_id)!.display_name }] : []),
                      { label: "Service", value: viewing.service_name },
                      { label: "Type", value: viewing.appointment_type },
                      { label: "Amount", value: `₹${viewing.amount}` },
                      { label: "Payment", value: paymentLabel(viewing) },
                      ...(viewing.payment_reference ? [{ label: viewing.payment_method === "upi" ? "UTR" : "Card ref.", value: viewing.payment_reference }] : []),
                      ...(viewing.patient_age != null ? [{ label: "Age", value: `${viewing.patient_age} yrs` }] : []),
                      ...(viewing.patient_gender ? [{ label: "Gender", value: viewing.patient_gender }] : []),
                      ...(viewing.patient_weight != null ? [{ label: "Weight", value: `${viewing.patient_weight} kg` }] : []),
                    ].map((item) => (
                      <div key={item.label} className="bg-secondary rounded-xl p-3">
                        <div className="text-[11px] text-muted-foreground mb-1">{item.label}</div>
                        <div className="font-medium text-sm text-foreground capitalize truncate">{item.value}</div>
                      </div>
                    ))}
                  </div>

                  {can("appointments.edit") && ["pending", "pay_at_clinic"].includes(viewing.payment_status) && (
                    <div className="space-y-2">
                      <div className="text-xs text-muted-foreground uppercase tracking-wide">Collect payment (₹{viewing.amount})</div>
                      <Button size="sm" variant="outline" className="h-9 text-xs" disabled={writeDisabled} onClick={() => setCollectFor(viewing)}>
                        Record payment
                      </Button>
                    </div>
                  )}

                  {viewing.appointment_type === "online" && (
                    <VideoConsultationCard
                      appointmentId={viewing.id}
                      date={viewing.date}
                      timeSlot={viewing.time_slot}
                      role="doctor"
                      status={viewing.status}
                      hasMeeting={!!viewing.zoom_join_url}
                      onCreated={load}
                    />
                  )}

                  {(viewing.chief_complaint || viewing.notes) && (
                    <div className="space-y-2">
                      {viewing.chief_complaint && (
                        <div>
                          <div className="text-[11px] text-muted-foreground mb-1">Chief complaint</div>
                          <p className="text-sm text-foreground">{viewing.chief_complaint}</p>
                        </div>
                      )}
                      {viewing.notes && (
                        <div>
                          <div className="text-[11px] text-muted-foreground mb-1">Notes</div>
                          <p className="text-sm text-foreground whitespace-pre-wrap">{viewing.notes}</p>
                        </div>
                      )}
                    </div>
                  )}

                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

      <Dialog open={!!rescheduling} onOpenChange={(o) => !o && setRescheduling(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Reschedule Appointment</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {isMulti && !isDoctorLogin && (
              <div className="space-y-1.5">
                <Label htmlFor="reschedule-doctor">Doctor</Label>
                <PractitionerSelect id="reschedule-doctor" options="bookable" includeIds={rescheduling?.practitioner_id ? [rescheduling.practitioner_id] : undefined} value={rescheduleForm.practitioner_id} onChange={(id) => setRescheduleForm({ ...rescheduleForm, practitioner_id: id })} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reschedule-date">Date</Label>
              <Input id="reschedule-date" type="date" min={todayStr} value={rescheduleForm.date} onChange={(e) => setRescheduleForm({ ...rescheduleForm, date: e.target.value })} className="h-10" />
            </div>
            <div className="space-y-1.5">
              <Label>Time</Label>
              <Input type="time" value={rescheduleForm.time_slot} onChange={(e) => setRescheduleForm({ ...rescheduleForm, time_slot: e.target.value })} className="h-10" />
            </div>
            {rescheduleNeedsTransfer && (
              <p className="text-xs text-muted-foreground" role="status">{practitionerErrorMessage("USE_QUEUE_TRANSFER")}</p>
            )}
            <Button onClick={submitReschedule} disabled={writeDisabled || rescheduleNeedsTransfer} className="w-full h-10 bg-royal hover:bg-royal/90">Save New Slot</Button>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deletingId} onOpenChange={(o) => !o && setDeletingId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this appointment?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. Patient records will remain, but this appointment will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
              onClick={() => { if (deletingId) { deleteAppointment(deletingId); setDeletingId(null); } }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Payment prompt when finishing an unpaid visit */}
      <PaymentCollectDialog
        open={!!payPrompt}
        onOpenChange={(o) => !o && setPayPrompt(null)}
        title={`Collect ₹${payPrompt?.amount ?? ""}`}
        description={`${payPrompt?.patient_name ?? ""} has not paid yet. How did they pay?`}
        onConfirm={(method, reference) => completeWithPayment(method, reference)}
        secondary={{ label: "Complete without payment", onClick: () => completeWithPayment(null) }}
      />

      {/* Payment recorded from the appointment detail panel */}
      <PaymentCollectDialog
        open={!!collectFor}
        onOpenChange={(o) => !o && setCollectFor(null)}
        title={`Collect ₹${collectFor?.amount ?? ""}`}
        description={`How did ${collectFor?.patient_name ?? "the patient"} pay?`}
        onConfirm={async (method, reference) => {
          if (!collectFor) return;
          if (await markPaid(collectFor.id, method, reference)) setCollectFor(null);
        }}
      />

      {/* Status-change confirmation when leaving a final state */}
      <AlertDialog open={!!confirmingChange} onOpenChange={(o) => !o && setConfirmingChange(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Change status from {confirmingChange && (statusConfig[confirmingChange.appointment.status]?.label ?? confirmingChange.appointment.status)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmingChange?.appointment.status === "completed"
                ? "This appointment is marked Completed and may already have an invoice counted in your revenue. Changing its status now will NOT delete or modify that invoice — it stays as a historical record. Are you sure you want to change the status?"
                : "This appointment is already marked as a final status. Are you sure you want to change it?"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmingChange(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmingChange) updateStatus(confirmingChange.appointment.id, confirmingChange.nextStatus);
                setConfirmingChange(null);
              }}
            >
              Yes, change status
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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

      {/* Floating bulk action bar */}
      <BulkSelectionBar
        itemLabel="appointment"
        selectedCount={selectedIds.size}
        allOnPageSelected={allOnPageSelected}
        onSelectAll={selectAllOnPage}
        onClear={clearSelection}
        onDeleteClick={() => { setBulkConfirmText(""); setBulkDeleteOpen(true); }}
      />

      {/* Bulk delete confirmation */}
      <AlertDialog
        open={bulkDeleteOpen}
        onOpenChange={(o) => { setBulkDeleteOpen(o); if (!o) setBulkConfirmText(""); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selectedIds.size} appointment{selectedIds.size === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. Patient records will remain, but these appointments will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {selectedIds.size >= 10 && (
            <div className="space-y-1.5">
              <Label className="text-xs">
                To confirm, type <span className="font-mono font-semibold">{selectedIds.size}</span> below:
              </Label>
              <Input
                value={bulkConfirmText}
                onChange={(e) => setBulkConfirmText(e.target.value)}
                placeholder={String(selectedIds.size)}
                className="h-10"
                autoFocus
              />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={selectedIds.size >= 10 && bulkConfirmText.trim() !== String(selectedIds.size)}
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground disabled:opacity-50"
              onClick={(e) => { e.preventDefault(); bulkDelete(); }}
            >
              Delete {selectedIds.size}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AppointmentsPage;
