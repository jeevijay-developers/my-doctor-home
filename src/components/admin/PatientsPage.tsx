import { patientsToCsv, patientSinceDate } from "@/lib/patientCsv";
import { TableRowsSkeleton } from "./skeletons/ListSkeletons";
import PatientImportDialog from "./PatientImportDialog";
import { clinicToday } from "@/lib/queue";
import { fetchPatientCreatedDates, monthWindow } from "@/lib/adminPerf/api";
import { useEffect, useRef, useState } from "react";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { ChevronDown, Users, Plus, Search, Mail, Calendar as CalendarIcon, Activity, Download, Upload, Trash2, FileHeart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/phone-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { format } from "date-fns";
import { isValidIndianPhone, normalizeIndianPhone, phoneErrorMessage } from "@/lib/phone";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import PaginationBar, { PAGE_SIZE } from "@/components/shared/PaginationBar";
import DateFilter from "@/components/shared/DateFilter";
import PatientVitalsFields from "./PatientVitalsFields";
import BulkSelectionBar from "./BulkSelectionBar";
import { CLICKABLE_ROW_CLASSES, clickableRowProps, stopRowClick } from "@/lib/clickableRow";
import { usePractitioners } from "@/hooks/usePractitioners";
import PractitionerSelect, { ALL_DOCTORS } from "./PractitionerSelect";
import PatientDoctorChips from "./PatientDoctorChips";
import {
  addressError, BLOOD_GROUPS, emailError, emergencyNameError, listItemsError, nameError, parseListItems, parseWeight, vitalsErrors,
} from "@/lib/patientIntake";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Exactly what the list, the detail sheet and the CSV export read (no select("*")). The view adds who has seen each patient.
const PATIENT_COLUMNS = "id, name, phone, email, age, gender, weight, first_visit, last_visit, total_visits, notes, patient_since, created_at";
const PATIENT_COLUMNS_MULTI = `${PATIENT_COLUMNS}, practitioner_ids, last_practitioner_id`;

const sanitizeSearchTerm = (term: string) => term.replace(/[,()%_]/g, " ").trim();

type Patient = {
  id: string; name: string; phone: string; email: string | null;
  age: number | null; gender: string | null; weight?: number | null; first_visit: string | null;
  last_visit: string | null; total_visits: number; notes: string | null;
  patient_since?: string | null; created_at?: string | null;
  // Only on rows read from patients_with_doctors (multi-doctor clinics).
  practitioner_ids?: string[] | null; last_practitioner_id?: string | null;
};

const blankNewPatient = () => ({
  name: "", phone: "", email: "", age: "", gender: "", weight: "",
  bloodGroup: "", address: "", emergencyName: "", emergencyPhone: "", allergies: "", conditions: "", notes: "",
});

const PatientsPage = () => {
  const { profile, isStaff, can, role, myPractitionerId } = useProfile();
  const { isMulti, byId } = usePractitioners();
  // Multi-doctor clinics only: a doctor login starts on their own patients, everyone else on all
  // doctors. Single-doctor clinics get no filter and read the plain patients table, as before.
  const [doctorFilterState, setDoctorFilter] = useState<string | null>(null);
  const doctorFilter = doctorFilterState ?? (role === "doctor" && myPractitionerId ? myPractitionerId : ALL_DOCTORS);
  const practitionerFilter = isMulti && doctorFilter !== ALL_DOCTORS ? doctorFilter : null;
  const navigate = useNavigate();
  const { accessLevel: trialAccessLevel } = useTrialStatus();
  const writeDisabled = trialAccessLevel === "grace";
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 350);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [dateFilterActive, setDateFilterActive] = useState(true);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [selected, setSelected] = useState<Patient | null>(null);
  const [datesWithVisits, setDatesWithVisits] = useState<Set<string>>(new Set());
  const [newPatient, setNewPatient] = useState(blankNewPatient);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [deleting, setDeleting] = useState<Patient | null>(null);

  // Bulk selection state — checkboxes are always visible on rows.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkConfirmText, setBulkConfirmText] = useState("");

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const clearSelection = () => setSelectedIds(new Set());

  const bulkDelete = async () => {
    if (!profile) return;
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    // Appointments keep their history (appointments.patient_id and
    // prescriptions.patient_id are ON DELETE SET NULL); medical-record tables cascade.
    // A later call-in or completion of a still-open booking re-creates the patient.
    const { error } = await supabase.from("patients").delete().in("id", ids).eq("doctor_id", profile.id);
    if (error) { toast.error("Could not delete patients"); return; }
    toast.success(`${ids.length} patient${ids.length === 1 ? "" : "s"} deleted`);
    setBulkDeleteOpen(false);
    setBulkConfirmText("");
    clearSelection();
    load();
  };

  const confirmDelete = async () => {
    if (!deleting || !profile) return;
    const { error } = await supabase.from("patients").delete().eq("id", deleting.id).eq("doctor_id", profile.id);
    if (error) { toast.error("Could not delete patient"); return; }
    setDeleting(null);
    setSelected(null);
    load();
    toast.success("Patient deleted");
  };

  const loadSeq = useRef(0);
  const load = async () => {
    if (!profile) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    // The view adds practitioner_ids; security_invoker keeps the patients and clinical-visibility RLS in force.
    let q = (isMulti ? supabase.from("patients_with_doctors") : supabase.from("patients")).select(isMulti ? PATIENT_COLUMNS_MULTI : PATIENT_COLUMNS, { count: "exact" }).eq("doctor_id", profile.id);
    if (dateFilterActive) {
      // The clinic day runs on IST whatever the browser's time zone is.
      const dayKey = format(selectedDate, "yyyy-MM-dd");
      const start = new Date(`${dayKey}T00:00:00+05:30`);
      const end = new Date(start.getTime() + 86400000);
      q = q.gte("created_at", start.toISOString()).lt("created_at", end.toISOString());
    }
    if (practitionerFilter) q = q.contains("practitioner_ids", [practitionerFilter]);
    const term = sanitizeSearchTerm(debouncedSearch);
    if (term) q = q.or(`name.ilike.%${term}%,phone.ilike.%${term}%`);
    q = q.order("last_visit", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").range(from, to);
    const { data, count, error } = await q;
    if (seq !== loadSeq.current) return;
    if (error) { console.error("Patients load failed:", error.message); setLoading(false); return; }
    setPatients((data || []) as unknown as Patient[]);
    setTotalCount(count ?? 0);
    setLoading(false);
  };
  // The realtime listener is created once, so it has to reach the CURRENT load
  // (current search, date filter and page) rather than the first render's.
  const loadRef = useRef<() => Promise<void>>(async () => {});
  loadRef.current = load;

  // Distinct visit dates for the calendar dot indicators — a separate,
  // unpaginated query since the loaded `patients` page no longer holds the
  // full set of records.
  const [visibleMonth, setVisibleMonth] = useState<Date>(selectedDate);
  // The calendar reopens on the selected day's month, so the dots must follow.
  useEffect(() => { setVisibleMonth(selectedDate); }, [selectedDate, calendarOpen]);
  const visibleMonthRef = useRef(visibleMonth);
  visibleMonthRef.current = visibleMonth;
  const datesSeq = useRef(0);
  // The RPC returns only the visible month's dates; without it (or on an odd answer) the original full scan runs.
  const loadDatesWithVisits = async () => {
    if (!profile) return;
    const seq = ++datesSeq.current;
    const { from, to } = monthWindow(visibleMonthRef.current);
    const rpcDates = await fetchPatientCreatedDates(from, to, null);
    if (rpcDates) {
      if (seq === datesSeq.current) setDatesWithVisits(rpcDates);
      return;
    }
    const dates = new Set<string>();
    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase
        .from("patients").select("created_at").eq("doctor_id", profile.id).range(start, start + 999);
      if (error || !data) break;
      data.forEach((r: any) => dates.add(format(new Date(r.created_at), "yyyy-MM-dd")));
      if (data.length < 1000) break;
    }
    if (seq === datesSeq.current) setDatesWithVisits(dates);
  };
  const loadDatesRef = useRef<() => Promise<void>>(async () => {});
  loadDatesRef.current = loadDatesWithVisits;

  // Reset to page 1 whenever the result set changes shape underneath the pager.
  useEffect(() => { setPage(1); }, [selectedDate, dateFilterActive, debouncedSearch, practitionerFilter]);

  useEffect(() => { load(); }, [profile, selectedDate, dateFilterActive, debouncedSearch, page, isMulti, practitionerFilter]);
  useEffect(() => { clearSelection(); }, [debouncedSearch, dateFilterActive, selectedDate, page, practitionerFilter]);
  useEffect(() => { loadDatesWithVisits(); }, [profile, visibleMonth]);

  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    if (page > totalPages) setPage(totalPages);
  }, [totalCount, page]);

  const reloadPatients = useDebouncedCallback(() => { loadRef.current(); loadDatesRef.current(); }, 1500);
  useEffect(() => {
    if (!profile) return;
    const channel = supabase.channel(`patients-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "patients", filter: `doctor_id=eq.${profile.id}` }, reloadPatients)
      .subscribe();
    return () => { reloadPatients.cancel(); supabase.removeChannel(channel); };
  }, [profile]);

  // Multi-doctor: the doctor chips come from appointments, visits and prescriptions, so a change there
  // (a new booking, a saved visit or slip) must refresh the list too. Debounced so a burst of events is
  // one reload; only the page is reloaded (the calendar dots only depend on patients). Window focus
  // also refreshes, because only some of these tables publish realtime events.
  useEffect(() => {
    if (!profile || !isMulti) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { loadRef.current(); }, 1500);
    };
    const channel = supabase.channel(`patients-doctors-${profile.id}`);
    for (const table of ["appointments", "patient_visits", "prescriptions"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `doctor_id=eq.${profile.id}` }, refresh);
    }
    channel.subscribe();
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [profile, isMulti]);

  const addPatient = async () => {
    if (!profile) return;
    setSubmitAttempted(true);
    const name = newPatient.name.trim();
    const nameProblem = nameError(newPatient.name);
    if (nameProblem) { toast.error(nameProblem); return; }
    if (!newPatient.phone.trim()) { toast.error("Phone number is required"); return; }
    if (!isValidIndianPhone(newPatient.phone)) { toast.error(phoneErrorMessage); return; }
    const vitalsProblem = Object.values(vitalsErrors(newPatient))[0];
    if (vitalsProblem) { toast.error(vitalsProblem); return; }
    const emailProblem = emailError(newPatient.email);
    if (emailProblem) { toast.error(emailProblem); return; }
    const extraProblem = addressError(newPatient.address) || emergencyNameError(newPatient.emergencyName)
      || (newPatient.emergencyPhone.trim() && !isValidIndianPhone(newPatient.emergencyPhone) ? `Emergency contact: ${phoneErrorMessage}` : null)
      || listItemsError(newPatient.allergies, "allergies") || listItemsError(newPatient.conditions, "conditions")
      || (newPatient.notes.trim().length > 2000 ? "Notes are too long (2000 characters at most)" : null);
    if (extraProblem) { setMoreOpen(true); toast.error(extraProblem); return; }
    const allergies = parseListItems(newPatient.allergies);
    const conditions = parseListItems(newPatient.conditions);
    const patientId = crypto.randomUUID();
    // Optional details are only sent when filled in, so a plain add behaves exactly as before.
    const optional: Record<string, string> = {};
    if (newPatient.bloodGroup) optional.blood_group = newPatient.bloodGroup;
    if (newPatient.address.trim()) optional.address = newPatient.address.trim();
    if (newPatient.emergencyName.trim()) optional.emergency_contact_name = newPatient.emergencyName.trim();
    if (newPatient.emergencyPhone.trim()) optional.emergency_contact_phone = normalizeIndianPhone(newPatient.emergencyPhone);
    if (newPatient.notes.trim()) optional.notes = newPatient.notes.trim();
    const { error } = await supabase.from("patients").insert({
      ...(allergies.length || conditions.length ? { id: patientId } : {}),
      doctor_id: profile.id, name, phone: normalizeIndianPhone(newPatient.phone),
      email: newPatient.email.trim() || null, age: Number(newPatient.age),
      gender: newPatient.gender, weight: parseWeight(newPatient.weight),
      ...optional,
    } as never);
    if (error) {
      // The database throttles direct adds (100 per clinic per hour); a long list belongs in Import.
      toast.error(
        error.code === "23505" ? "A patient with this name and phone number already exists."
        : error.message?.includes("PATIENT_RATE_LIMIT") ? "You have added many patients in the last hour. Please wait a while, or use Import for a long list."
        : "Could not add patient",
      );
      return;
    }
    let historyFailed = false;
    if (allergies.length) {
      const { error: e } = await supabase.from("patient_allergies").insert(
        allergies.map((allergy_name) => ({ patient_id: patientId, doctor_id: profile.id, allergy_name })),
      );
      if (e) historyFailed = true;
    }
    if (conditions.length) {
      const { error: e } = await supabase.from("patient_conditions").insert(
        conditions.map((condition_name) => ({ patient_id: patientId, doctor_id: profile.id, condition_name })),
      );
      if (e) historyFailed = true;
    }
    setShowNew(false);
    setNewPatient(blankNewPatient());
    setSubmitAttempted(false);
    setMoreOpen(false);
    load();
    toast.success("Patient added");
    if (historyFailed) toast.warning("Allergies or conditions could not be saved. Add them from the patient's medical record.");
  };

  const viewPatient = (p: Patient) => {
    setSelected(p);
  };

  // Export always covers every patient (not just the current page), so it
  // fetches independently of the paginated `patients` state.
  const exportPatients = async () => {
    if (!profile) return;
    // Page through everything: one select stops at 1000 rows and would silently truncate.
    const rows: Patient[] = [];
    for (let start = 0; ; start += 1000) {
      // Multi-doctor: the view adds who has seen each patient, for the "Seen by" column.
      const { data, error } = await (isMulti ? supabase.from("patients_with_doctors") : supabase.from("patients"))
        .select(isMulti ? PATIENT_COLUMNS_MULTI : PATIENT_COLUMNS).eq("doctor_id", profile.id)
        .order("last_visit", { ascending: false, nullsFirst: false }).order("id").range(start, start + 999);
      if (error) { toast.error("Could not export patients"); return; }
      rows.push(...((data || []) as unknown as Patient[]));
      if (!data || data.length < 1000) break;
    }
    if (!rows.length) { toast.info("No patients to export"); return; }
    // Built by the shared exporter so the columns always match what the importer reads.
    const seenBy = (p: Patient) => (p.practitioner_ids ?? []).map((id) => byId(id)?.display_name).filter(Boolean).join("; ");
    const csv = isMulti
      ? patientsToCsv(rows.map((p) => ({ ...p, seen_by: seenBy(p) })), { includeSeenBy: true })
      : patientsToCsv(rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `patients-${clinicToday()}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} patients to CSV`);
  };

  // Search and the date filter now happen server-side in load(), so the
  // current page's rows are already the filtered/paginated result set.
  const filtered = patients;
  const allOnPageSelected = filtered.length > 0 && selectedIds.size === filtered.length;
  const selectAllOnPage = () => {
    if (allOnPageSelected) clearSelection();
    else setSelectedIds(new Set(filtered.map((p) => p.id)));
  };

  return (
    <div
      className={`max-w-6xl mx-auto space-y-5 transition-[padding] duration-150 ${
        selectedIds.size > 0 ? "pb-[calc(10rem+env(safe-area-inset-bottom))] sm:pb-0" : ""
      }`}
    >
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
            <Users className="h-6 w-6 text-teal" /> Patients
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">{search || dateFilterActive || practitionerFilter ? `${totalCount} patient${totalCount === 1 ? "" : "s"} match your filters` : `${totalCount} patient${totalCount === 1 ? "" : "s"}`}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:flex-wrap">
          <Button variant="outline" onClick={() => exportPatients()} className="h-10"><Download className="h-4 w-4 mr-1.5" /> Export CSV</Button>
          {can("patients.add") && (
            <Button
              variant="outline"
              className="h-10"
              disabled={writeDisabled}
              title={writeDisabled ? "Upgrade to continue editing" : undefined}
              onClick={() => setShowImport(true)}
            >
              <Upload className="h-4 w-4 mr-1.5" /> Import CSV
            </Button>
          )}
          {can("patients.add") && profile && (
            <PatientImportDialog
              open={showImport}
              onOpenChange={setShowImport}
              doctorId={profile.id}
              onImported={() => { load(); loadDatesWithVisits(); }}
            />
          )}
          {can("patients.add") && (
          <Dialog open={showNew} onOpenChange={(open) => { setShowNew(open); if (open) { setNewPatient(blankNewPatient()); setSubmitAttempted(false); } }}>
            <DialogTrigger asChild>
              <Button
                className="bg-royal hover:bg-royal/90 h-10 col-span-2 sm:col-span-1"
                disabled={writeDisabled}
                title={writeDisabled ? "Upgrade to continue editing" : undefined}
              >
                <Plus className="h-4 w-4 mr-1" /> Add Patient
              </Button>
            </DialogTrigger>
          <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
            <DialogHeader><DialogTitle>Add Patient</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="new-patient-name">Name *</Label>
                  <Input id="new-patient-name" aria-describedby="new-patient-name-error" maxLength={100} value={newPatient.name} onChange={(e) => setNewPatient({ ...newPatient, name: e.target.value })} aria-invalid={submitAttempted && !!nameError(newPatient.name)} className="h-10" />
                  {submitAttempted && nameError(newPatient.name) && (
                    <p id="new-patient-name-error" role="alert" className="text-[11px] text-destructive">{nameError(newPatient.name)}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-patient-phone">Phone *</Label>
                  <PhoneInput id="new-patient-phone" aria-describedby="new-patient-phone-error" value={newPatient.phone} onChange={(e) => setNewPatient({ ...newPatient, phone: e.target.value })} placeholder="10-digit mobile" className="h-10" />
                  {newPatient.phone && !isValidIndianPhone(newPatient.phone) ? (
                    <p id="new-patient-phone-error" role="alert" className="text-[11px] text-destructive">{phoneErrorMessage}</p>
                  ) : submitAttempted && !newPatient.phone.trim() ? (
                    <p id="new-patient-phone-error" role="alert" className="text-[11px] text-destructive">Phone number is required</p>
                  ) : null}
                </div>
              </div>
              <PatientVitalsFields
                idPrefix="new-patient"
                age={newPatient.age}
                gender={newPatient.gender}
                weight={newPatient.weight}
                onChange={(patch) => setNewPatient((prev) => ({ ...prev, ...patch }))}
                errors={submitAttempted ? vitalsErrors(newPatient) : {}}
              />
              <div className="space-y-1.5">
                <Label htmlFor="new-patient-email">Email <span className="text-muted-foreground text-xs font-normal">(optional)</span></Label>
                <Input id="new-patient-email" aria-describedby="new-patient-email-error" type="email" value={newPatient.email} onChange={(e) => setNewPatient({ ...newPatient, email: e.target.value })} aria-invalid={submitAttempted && !!emailError(newPatient.email)} className="h-10" />
                {submitAttempted && emailError(newPatient.email) && (
                  <p id="new-patient-email-error" role="alert" className="text-[11px] text-destructive">{emailError(newPatient.email)}</p>
                )}
              </div>
              <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" className="w-full justify-between h-10 px-2 text-sm font-medium">
                    More details (optional)
                    <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-4 pt-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="new-patient-blood">Blood group</Label>
                      <Select value={newPatient.bloodGroup} onValueChange={(v) => setNewPatient({ ...newPatient, bloodGroup: v })}>
                        <SelectTrigger id="new-patient-blood" aria-label="Blood group" className="h-10"><SelectValue placeholder="Select" /></SelectTrigger>
                        <SelectContent>{BLOOD_GROUPS.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="new-patient-address">Address / city</Label>
                      <Input id="new-patient-address" maxLength={200} value={newPatient.address} onChange={(e) => setNewPatient({ ...newPatient, address: e.target.value })} className="h-10" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="new-patient-emergency-name">Emergency contact name</Label>
                      <Input id="new-patient-emergency-name" maxLength={100} value={newPatient.emergencyName} onChange={(e) => setNewPatient({ ...newPatient, emergencyName: e.target.value })} className="h-10" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="new-patient-emergency-phone">Emergency contact phone</Label>
                      <PhoneInput id="new-patient-emergency-phone" value={newPatient.emergencyPhone} onChange={(e) => setNewPatient({ ...newPatient, emergencyPhone: e.target.value })} placeholder="10-digit mobile" className="h-10" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="new-patient-allergies">Known allergies</Label>
                    <Input id="new-patient-allergies" value={newPatient.allergies} onChange={(e) => setNewPatient({ ...newPatient, allergies: e.target.value })} placeholder="Separate with commas, e.g. Penicillin, Peanuts" className="h-10" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="new-patient-conditions">Existing conditions</Label>
                    <Input id="new-patient-conditions" value={newPatient.conditions} onChange={(e) => setNewPatient({ ...newPatient, conditions: e.target.value })} placeholder="Separate with commas, e.g. Diabetes, Hypertension" className="h-10" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="new-patient-notes">Notes</Label>
                    <Textarea id="new-patient-notes" maxLength={2000} rows={3} value={newPatient.notes} onChange={(e) => setNewPatient({ ...newPatient, notes: e.target.value })} />
                  </div>
                </CollapsibleContent>
              </Collapsible>
              <Button onClick={addPatient} disabled={writeDisabled} className="w-full h-10 bg-royal hover:bg-royal/90">Add Patient</Button>
            </div>
          </DialogContent>
        </Dialog>
          )}
        </div>
      </div>

      <DateFilter
        selectedDate={selectedDate}
        dateFilterActive={dateFilterActive}
        calendarOpen={calendarOpen}
        onCalendarOpenChange={setCalendarOpen}
        onDateChange={(date) => { setSelectedDate(date); setDateFilterActive(true); setCalendarOpen(false); }}
        onClear={() => setDateFilterActive(false)}
        datesWithRecords={datesWithVisits}
        onMonthChange={setVisibleMonth}
        markerClassName="after:bg-teal"
        activeLabel="Showing patients registered"
        inactiveLabel="Showing all patients"
        clearClassName="text-teal"
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9 h-10" placeholder="Search by name or phone..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {isMulti && (
          <PractitionerSelect allowAll value={doctorFilter} onChange={setDoctorFilter} className="w-full sm:w-52" aria-label="Doctor filter" />
        )}
      </div>

      {filtered.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground">
            {selectedIds.size > 0 ? (
              <span>{selectedIds.size} of {filtered.length} selected on this page</span>
            ) : (
              <span>{filtered.length} patient{filtered.length === 1 ? "" : "s"} on this page</span>
            )}
          </div>
        </div>
      )}

      {/* Patient Table */}
      {loading ? (
        <Card className="border-border/60 shadow-none" aria-busy="true" aria-label="Loading patients">
          <CardContent className="p-4"><TableRowsSkeleton rows={8} /></CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="border-border/60 shadow-none">
          <CardContent className="py-16 text-center">
            <Users className="h-12 w-12 text-teal/20 mx-auto mb-3" />
            <p className="text-muted-foreground font-medium">
              {search || dateFilterActive || practitionerFilter ? "No patients match your filters" : "No patients yet"}
            </p>
            <p className="text-xs text-muted-foreground/60 mt-1">
              {search || dateFilterActive || practitionerFilter ? "Try a different search, date or doctor" : "Add your first patient to get started"}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Table — tablet/desktop */}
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
                          aria-label="Select all patients on this page"
                          className="h-5 w-5 rounded"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Phone</th>
                    {isMulti && <th className="px-4 py-3">Doctor</th>}
                    <th className="px-4 py-3 hidden md:table-cell">Age / Gender</th>
                    <th className="px-4 py-3 hidden lg:table-cell">Last Visit</th>
                    <th className="px-4 py-3">Visits</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const isSelected = selectedIds.has(p.id);
                    return (
                      <tr
                        key={p.id}
                        {...clickableRowProps(() => viewPatient(p), `View patient ${p.name}`)}
                        className={`border-b border-border/60 last:border-0 transition-colors ${CLICKABLE_ROW_CLASSES} ${
                          isSelected ? "bg-royal/5" : ""
                        }`}
                      >
                        {!isStaff && (
                          <td className="pl-4 pr-2 py-3 w-10" onClick={stopRowClick}>
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={() => toggleSelected(p.id)}
                              aria-label={`Select ${p.name}`}
                              className="h-5 w-5 rounded"
                            />
                          </td>
                        )}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-teal/10 flex items-center justify-center text-sm font-bold text-teal flex-shrink-0">
                              {p.name?.charAt(0)?.toUpperCase() || "P"}
                            </div>
                            <div className="min-w-0">
                              <span className="font-semibold text-foreground truncate block">
                                {p.name}
                              </span>
                              {p.email && <div className="text-xs text-muted-foreground truncate">{p.email}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-foreground whitespace-nowrap">{p.phone}</td>
                        {isMulti && (
                          <td className="px-4 py-3"><PatientDoctorChips ids={p.practitioner_ids} lastId={p.last_practitioner_id} /></td>
                        )}
                        <td className="px-4 py-3 text-muted-foreground hidden md:table-cell whitespace-nowrap">
                          {p.age || p.gender ? `${p.age ?? "—"}${p.gender ? `, ${p.gender}` : ""}` : "—"}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground hidden lg:table-cell whitespace-nowrap">
                          {p.last_visit || "—"}
                        </td>
                        <td className="px-4 py-3 font-medium text-foreground">{p.total_visits}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Cards — mobile */}
          <div className="md:hidden space-y-2">
            {filtered.map((p) => {
              const isSelected = selectedIds.has(p.id);
              return (
                <Card
                  key={p.id}
                  {...clickableRowProps(() => viewPatient(p), `View patient ${p.name}`)}
                  className={`border-border/60 shadow-none transition-colors ${CLICKABLE_ROW_CLASSES} ${isSelected ? "bg-royal/5 border-royal/30" : ""}`}
                >
                  <CardContent className="p-4 flex items-start gap-3">
                    {!isStaff && (
                      <div className="pt-1" onClick={stopRowClick}>
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => toggleSelected(p.id)}
                          aria-label={`Select ${p.name}`}
                          className="h-5 w-5 rounded"
                        />
                      </div>
                    )}
                    <div className="w-9 h-9 rounded-full bg-teal/10 flex items-center justify-center text-sm font-bold text-teal flex-shrink-0">
                      {p.name?.charAt(0)?.toUpperCase() || "P"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-foreground truncate block">
                        {p.name}
                      </span>
                      <div className="text-xs text-muted-foreground mt-0.5 truncate">
                        {p.phone}{p.email ? ` · ${p.email}` : ""}
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">
                        {p.age || p.gender ? `${p.age ?? "—"}${p.gender ? `, ${p.gender}` : ""} · ` : ""}
                        {p.total_visits} visit{p.total_visits === 1 ? "" : "s"}{p.last_visit ? ` · last ${p.last_visit}` : ""}
                      </div>
                      <PatientDoctorChips ids={p.practitioner_ids} lastId={p.last_practitioner_id} className="mt-1.5" />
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

      {/* Patient Detail Sheet */}
      <Sheet open={!!selected} onOpenChange={() => setSelected(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          {selected && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-4 mt-2">
                  <div className="w-16 h-16 rounded-full bg-teal/10 flex items-center justify-center text-2xl font-bold text-teal">
                    {selected.name?.charAt(0)?.toUpperCase() || "P"}
                  </div>
                  <div>
                    <SheetTitle className="text-primary text-lg">{selected.name}</SheetTitle>
                    {selected.phone ? (
                      <a href={`tel:${selected.phone}`} className="text-sm text-muted-foreground hover:text-royal transition-colors">
                        {selected.phone}
                      </a>
                    ) : (
                      <p className="text-sm text-muted-foreground">—</p>
                    )}
                  </div>
                </div>
              </SheetHeader>
              <div className="mt-6 space-y-6">
                {can("patients.medical_records") && (
                <Button
                  className="w-full h-10 bg-royal hover:bg-royal/90"
                  onClick={() => navigate(`/admin/patients/${selected.id}`)}
                >
                  <FileHeart className="h-4 w-4 mr-2" /> Open Medical Record
                </Button>
                )}

                <div className="grid grid-cols-2 gap-3">
                  {[
                    {
                      label: "Email",
                      value: selected.email ? (
                        <a href={`mailto:${selected.email}`} className="hover:text-royal transition-colors break-all">
                          {selected.email}
                        </a>
                      ) : "—",
                      icon: Mail,
                    },
                    { label: "Age", value: selected.age ? `${selected.age} years` : "—", icon: Activity },
                    { label: "Gender", value: selected.gender || "—", icon: Users },
                    { label: "Weight", value: selected.weight != null ? `${selected.weight} kg` : "—", icon: Activity },
                    { label: "Patient Since", value: (() => { const d = patientSinceDate(selected); return d ? format(new Date(`${d}T00:00:00`), "dd MMM yyyy") : "—"; })(), icon: CalendarIcon },
                    { label: "Total Visits", value: String(selected.total_visits), icon: CalendarIcon },
                  ].map(item => (
                    <div key={item.label} className="bg-secondary rounded-xl p-3">
                      <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                        <item.icon className="h-3.5 w-3.5" />
                        <span className="text-[11px]">{item.label}</span>
                      </div>
                      <div className="font-medium text-sm text-foreground">{item.value}</div>
                    </div>
                  ))}
                </div>

                {isMulti && (selected.practitioner_ids?.length ?? 0) > 0 && (
                  <div className="bg-secondary rounded-xl p-3">
                    <div className="text-[11px] text-muted-foreground mb-1">Seen by</div>
                    <PatientDoctorChips ids={selected.practitioner_ids} lastId={selected.last_practitioner_id} max={6} />
                  </div>
                )}

                {!isStaff && (
                <div className="pt-4 border-t border-border">
                  <Button variant="outline" className="w-full text-destructive border-destructive/30 hover:bg-destructive/5"
                    onClick={() => setDeleting(selected)}>
                    <Trash2 className="h-4 w-4 mr-2" /> Delete Patient Record
                  </Button>
                </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete patient record?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <strong>{deleting?.name}</strong>'s record and cannot be undone.
              Their past appointments will be kept in the appointment history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Floating bulk action bar */}
      <BulkSelectionBar
        itemLabel="patient"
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
            <AlertDialogTitle>Delete {selectedIds.size} patient{selectedIds.size === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. Past appointments and invoices for these patients will remain in your records; linked prescriptions will be kept but detached from the patient.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {selectedIds.size >= 10 && (
            <div className="space-y-1.5">
              <Label htmlFor="bulk-confirm-count" className="text-xs">
                To confirm, type <span className="font-mono font-semibold">{selectedIds.size}</span> below:
              </Label>
              <Input
                id="bulk-confirm-count"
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

export default PatientsPage;
