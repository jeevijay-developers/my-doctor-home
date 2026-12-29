import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { consultFor, useCanWriteRx, writeRxUrl } from "@/lib/rx/writeRxLink";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePlanAccess } from "@/hooks/usePlanAccess";
import { LoadErrorAlert, TableRowsSkeleton } from "./skeletons/ListSkeletons";
import { Activity, CalendarCheck, FilePlus2, Search, Filter, Phone, ListChecks, Users } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { format } from "date-fns";
import LiveQueue from "./LiveQueue";
import { fetchAppointmentDates, fetchAppointmentStatusCounts, monthWindow } from "@/lib/adminPerf/api";
import { isUnpaid, queueErrorMessage } from "@/lib/queue";
import { PaymentCollectDialog } from "./PaymentCollect";
import VideoConsultationCard from "@/components/VideoConsultationCard";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import PaginationBar, { PAGE_SIZE } from "@/components/shared/PaginationBar";
import DateFilter from "@/components/shared/DateFilter";
import BulkSelectionBar from "./BulkSelectionBar";
import { appointmentSerialNumber } from "@/lib/appointmentList";
import { usePractitioners } from "@/hooks/usePractitioners";
import PractitionerSelect, { ALL_DOCTORS } from "./PractitionerSelect";
import NewAppointmentDialog from "./appointments/NewAppointmentDialog";
import RescheduleDialog from "./appointments/RescheduleDialog";
import { canRecordVitalsFor } from "@/lib/rx/recordVitals";
// Loaded only when someone opens it, so the list stays light.
const RecordVitalsDialog = lazy(() => import("./appointments/RecordVitalsDialog"));
import BulkDeleteDialog from "./appointments/BulkDeleteDialog";
import { AppointmentRow, AppointmentCard } from "./appointments/AppointmentRow";
import { FINAL_STATUSES, paymentLabel, statusConfig, statusOptionsFor, syncZoom, type Appointment } from "./appointments/shared";

// Escapes characters that would otherwise break PostgREST's .or() filter
// string syntax (commas/parens are filter-list separators, % and _ are
// ilike wildcards) when a raw search term is interpolated into it.
const sanitizeSearchTerm = (term: string) => term.replace(/[,()%_]/g, " ").trim();

// Every column the list, cards, detail sheet and dialogs read (no select("*"): the table has many more).
const APPOINTMENT_LIST_COLUMNS =
  "id, patient_name, patient_phone, patient_age, patient_gender, patient_email, service_name, appointment_type, date, time_slot, status, payment_status, amount, token_number, chief_complaint, notes, reschedule_count, queue_number, payment_method, payment_gateway, payment_reference, patient_weight, zoom_meeting_id, zoom_join_url, practitioner_id";


const AppointmentsPage = () => {
  const navigate = useNavigate();
  const { profile, isStaff, can, role, myPractitionerId } = useProfile();
  const canWriteRx = useCanWriteRx();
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
  // Default doctor for a new booking: the doctor being filtered on, else the logged-in doctor;
  // otherwise the front desk must choose.
  const getDefaultPractitionerId = () =>
    isBookableId(practitionerFilter) ? practitionerFilter : isBookableId(myPractitionerId) ? myPractitionerId : null;
  const canEdit = can("appointments.edit");
  const canCancel = can("appointments.cancel");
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
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [dateFilterActive, setDateFilterActive] = useState(true);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [datesWithAppointments, setDatesWithAppointments] = useState<Set<string>>(new Set());
  // ?tab=queue (e.g. from the dashboard) opens straight on the live queue.
  const [view, setView] = useState<"list" | "queue">(() => (searchParams.get("tab") === "queue" ? "queue" : "list"));
  const [rescheduling, setRescheduling] = useState<Appointment | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [viewing, setViewing] = useState<Appointment | null>(null);
  const [vitalsFor, setVitalsFor] = useState<Appointment | null>(null);
  const openVitals = useCallback((a: Appointment) => setVitalsFor(a), []);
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

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  const clearSelection = () => setSelectedIds(new Set());

  // Overdue appointments (never-called -> no-show, called-but-never-closed -> completed)
  // are closed by the nightly expire_overdue_appointments() job on the server. The page
  // used to do it from whichever browser opened it, using that browser's clock, which
  // could flip a patient who was still waiting to "no show".

  // loading: a list request is in flight (previous rows stay visible, dimmed); loadError: the last one failed.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const load = async () => {
    if (!profile) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let q = supabase.from("appointments").select(APPOINTMENT_LIST_COLUMNS, { count: "exact" }).eq("doctor_id", profile.id);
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
    if (error) {
      console.error("Appointments load failed:", error.message);
      setLoadError(true);
      setLoading(false);
      return;
    }
    setAppointments((data || []) as Appointment[]);
    setTotalCount(count ?? 0);
    setLoadError(false);
    setLoading(false);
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
    // One server-side scan; if the function is not available the four head counts below run as before.
    const rpcCounts = await fetchAppointmentStatusCounts(dateFilterActive ? format(selectedDate, "yyyy-MM-dd") : null, practitionerFilter);
    if (rpcCounts) {
      if (seq === countsSeq.current) setStatusCounts(rpcCounts);
      return;
    }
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

  // Calendar dots. The RPC returns only the visible month's dates; without it (or on an odd answer)
  // the original full scan runs. The visible month follows the calendar (DateFilter onMonthChange).
  const [visibleMonth, setVisibleMonth] = useState<Date>(selectedDate);
  // The calendar reopens on the selected day's month, so the dots must follow.
  useEffect(() => { setVisibleMonth(selectedDate); }, [selectedDate, calendarOpen]);
  const visibleMonthRef = useRef(visibleMonth);
  visibleMonthRef.current = visibleMonth;
  const datesSeq = useRef(0);
  const loadDatesWithAppointments = async () => {
    if (!profile) return;
    const seq = ++datesSeq.current;
    const { from, to } = monthWindow(visibleMonthRef.current);
    const rpcDates = await fetchAppointmentDates(from, to, null);
    if (rpcDates) {
      if (seq === datesSeq.current) setDatesWithAppointments(rpcDates);
      return;
    }
    // Page through the dates: a single select stops at 1000 rows and would hide the rest.
    const dates = new Set<string>();
    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase
        .from("appointments").select("date").eq("doctor_id", profile.id).range(start, start + 999);
      if (error || !data) break;
      data.forEach((r: any) => dates.add(r.date));
      if (data.length < 1000) break;
    }
    if (seq === datesSeq.current) setDatesWithAppointments(dates);
  };
  loadDatesRef.current = loadDatesWithAppointments;

  useEffect(() => { loadDatesWithAppointments(); }, [profile, visibleMonth]);

  const viewRef = useRef(view);
  viewRef.current = view;
  const prevView = useRef(view);
  useEffect(() => {
    // Coming back from the queue tab: the list was not refreshed while it was hidden.
    if (prevView.current === "queue" && view === "list") { loadRef.current(); loadStatusCountsRef.current(); }
    prevView.current = view;
  }, [view]);

  // One staff action fires several row events: coalesce them into one reload. The queue
  // tab has its own live view, so the list is not refetched behind it.
  const reloadList = useDebouncedCallback(() => {
    if (viewRef.current === "queue") return;
    loadRef.current();
    loadStatusCountsRef.current();
  }, 300);
  // The calendar dots page through every appointment date: refresh them on a slower debounce,
  // and not at all while the tab is hidden.
  const reloadDates = useDebouncedCallback(() => { loadDatesRef.current(); }, 1500, () => document.hidden);
  useEffect(() => {
    if (!profile) return;
    const onChange = () => { reloadList(); reloadDates(); };
    const channel = supabase.channel("appointments-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments", filter: `doctor_id=eq.${profile.id}` }, onChange)
      .subscribe();
    return () => {
      reloadList.cancel();
      reloadDates.cancel();
      supabase.removeChannel(channel);
    };
  }, [profile]);

  // BUG-014: status can be changed at any time. The patient record, the visit count and
  // the invoice are handled by the database when an appointment becomes completed
  // (sync_appointment_patient / invoice_on_appointment_billable), so the same result
  // follows whichever screen changes the status, and a double click cannot count twice.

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
  const getStatusOptions = (currentStatus: string) => statusOptionsFor(currentStatus, canEdit, canCancel);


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

  // Stable handlers for the memoized rows/dialogs: they always call the latest render's logic.
  const latestHandlers = useRef({ requestStatusChange, getDefaultPractitionerId });
  latestHandlers.current = { requestStatusChange, getDefaultPractitionerId };
  const handleStatusChange = useCallback((a: Appointment, next: string) => latestHandlers.current.requestStatusChange(a, next), []);
  const getDefaultPractitionerIdStable = useCallback(() => latestHandlers.current.getDefaultPractitionerId(), []);
  const reload = useCallback(() => { void loadRef.current(); }, []);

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

  const openReschedule = useCallback((a: Appointment) => { setRescheduling(a); }, []);

  // Search, status and date filtering now happen server-side in load(), so
  // the current page's rows are already the filtered/paginated result set.
  const filtered = appointments;
  const allOnPageSelected = filtered.length > 0 && selectedIds.size === filtered.length;
  const selectAllOnPage = () => {
    if (allOnPageSelected) clearSelection();
    else setSelectedIds(new Set(filtered.map((a) => a.id)));
  };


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
        <NewAppointmentDialog
          profile={profile}
          writeDisabled={writeDisabled}
          isMulti={isMulti}
          byId={byId}
          primaryId={primary?.id ?? null}
          getDefaultPractitionerId={getDefaultPractitionerIdStable}
          onSaved={reload}
        />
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
        onMonthChange={setVisibleMonth}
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
      {loadError && (
        <LoadErrorAlert message="Could not load appointments." onRetry={() => { void load(); }} />
      )}
      {filtered.length === 0 && loading && !loadError ? (
        <Card className="border-border/60 shadow-none" aria-busy="true" aria-label="Loading appointments">
          <CardContent className="p-4"><TableRowsSkeleton rows={8} /></CardContent>
        </Card>
      ) : filtered.length === 0 && loadError ? null : filtered.length === 0 ? (
        <Card className="border-border/60 shadow-none">
          <CardContent className="py-16 text-center">
            <CalendarCheck className="h-12 w-12 text-royal/20 mx-auto mb-3" />
            <p className="text-muted-foreground font-medium">No appointments found</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Try adjusting your filters or add a new appointment</p>
          </CardContent>
        </Card>
      ) : (
        <div className={loading ? "space-y-5 opacity-60 transition-opacity" : "space-y-5"} aria-busy={loading}>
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
                  {filtered.map((a, index) => (
                    <AppointmentRow
                      key={a.id}
                      appointment={a}
                      serialNumber={appointmentSerialNumber(index, page, PAGE_SIZE)}
                      isSelected={selectedIds.has(a.id)}
                      isStaff={isStaff}
                      doctorName={isMulti ? byId(a.practitioner_id)?.display_name ?? null : null}
                      canEdit={canEdit}
                      canCancel={canCancel}
                      onView={setViewing}
                      onToggle={toggleSelected}
                      onReschedule={openReschedule}
                      onStatusChange={handleStatusChange}
                onRecordVitals={canEdit && !writeDisabled ? openVitals : undefined}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Cards — mobile */}
          <div className="md:hidden space-y-2">
            {filtered.map((a, index) => (
              <AppointmentCard
                key={a.id}
                appointment={a}
                serialNumber={appointmentSerialNumber(index, page, PAGE_SIZE)}
                isSelected={selectedIds.has(a.id)}
                isStaff={isStaff}
                doctorName={isMulti ? byId(a.practitioner_id)?.display_name ?? null : null}
                canEdit={canEdit}
                canCancel={canCancel}
                onView={setViewing}
                onToggle={toggleSelected}
                onReschedule={openReschedule}
                onStatusChange={handleStatusChange}
                onRecordVitals={canEdit && !writeDisabled ? openVitals : undefined}
              />
            ))}
          </div>
        </div>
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
                      { label: "Diagnosis", value: viewing.service_name },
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

                  {canEdit && canRecordVitalsFor(viewing.status) && (
                    <Button size="sm" variant="outline" className="h-9 text-xs mr-2" disabled={writeDisabled} onClick={() => setVitalsFor(viewing)}>
                      <Activity className="h-3.5 w-3.5 mr-1" /> Record vitals
                    </Button>
                  )}

                  {canWriteRx && (
                    <Button size="sm" variant="outline" className="h-9 text-xs" asChild>
                      <Link to={writeRxUrl({ appointmentId: viewing.id, consult: consultFor(viewing.appointment_type) }) ?? "/admin/prescriptions"}>
                        <FilePlus2 className="h-3.5 w-3.5 mr-1" /> Write prescription
                      </Link>
                    </Button>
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

      {vitalsFor && (
        <Suspense fallback={null}>
          <RecordVitalsDialog
            appointmentId={vitalsFor.id}
            patientName={vitalsFor.patient_name}
            open
            onOpenChange={(o) => !o && setVitalsFor(null)}
            onSaved={() => setVitalsFor(null)}
          />
        </Suspense>
      )}

      <RescheduleDialog
        appointment={rescheduling}
        onClose={() => setRescheduling(null)}
        onSaved={reload}
        isMulti={isMulti}
        isDoctorLogin={isDoctorLogin}
        writeDisabled={writeDisabled}
      />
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

      {/* Floating bulk action bar */}
      <BulkSelectionBar
        itemLabel="appointment"
        selectedCount={selectedIds.size}
        allOnPageSelected={allOnPageSelected}
        onSelectAll={selectAllOnPage}
        onClear={clearSelection}
        onDeleteClick={() => setBulkDeleteOpen(true)}
      />

      {/* Bulk delete confirmation */}
      <BulkDeleteDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        selectedIds={selectedIds}
        onDeleted={() => { setBulkDeleteOpen(false); clearSelection(); reload(); }}
      />
    </div>
  );
};

export default AppointmentsPage;
