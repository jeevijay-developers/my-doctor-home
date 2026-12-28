import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { Link, Navigate, useLocation } from "react-router-dom";
import { BarChart3, FileText, LayoutTemplate, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { format } from "date-fns";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { PAGE_SIZE } from "@/components/shared/PaginationBar";
import BulkSelectionBar from "./BulkSelectionBar";
import { usePractitioners } from "@/hooks/usePractitioners";
import { ALL_DOCTORS } from "./PractitionerSelect";
import { friendlyRxError } from "@/lib/rx/issue";
import { slipDoctor } from "@/lib/practitioners/slipDoctor";
import { usePrescriptionTemplates } from "@/hooks/usePrescriptionTemplates";
import { useErxAccess } from "@/hooks/useErxAccess";
import FollowUpsDue from "./prescriptions/erx/FollowUpsDue";
import AiClinicSwitch from "./prescriptions/erx/AiClinicSwitch";
import PrescriptionList, { BulkDeleteDialog } from "./prescriptions/PrescriptionList";
import { useRxDispenseSummary } from "@/hooks/useRxDispenseSummary";
import PrescriptionDetailSheet from "./prescriptions/PrescriptionDetailSheet";
import { OffscreenSlip, SlipPreviewDialog, useSlipActions } from "./prescriptions/SlipPreviewDialog";
import { RX_LIST_COLUMNS, fetchCurrentRx, fetchRxDetail, hasRxDetail, sanitizeSearchTerm, type Prescription } from "./prescriptions/rxShared";
const PrescriptionTemplatesDialog = lazy(() => import("./prescription-template/PrescriptionTemplatesDialog"));

const PrescriptionsPage = () => {
  const { profile, isStaff, can, role, myPractitionerId } = useProfile();
  const { isMulti, byId, practitioners } = usePractitioners();
  const { enabled: erxEnabled } = useErxAccess();
  // A doctor login writes as themselves only (RLS enforces it; the database fills the author in).
  // Everyone else who may write a prescription (the owner, reception) names the prescribing doctor
  // explicitly: the owner has their own doctor row too, so "the caller" is NOT a safe default.
  const isDoctorLogin = role === "doctor" && !!myPractitionerId;
  // RLS is the real guard: in a multi-doctor clinic only the author or the owner may change a prescription.
  // Only the owner may re-assign a prescription to another doctor (RLS refuses a doctor login).
  const ownerEditsDoctor = isMulti && role === "owner";
  const canChangeRx = (rx: Prescription) =>
    !isMulti || role === "owner" || (!!myPractitionerId && rx.practitioner_id === myPractitionerId);
  const [doctorFilter, setDoctorFilter] = useState<string>(ALL_DOCTORS);
  const location = useLocation();
  const { accessLevel: trialAccessLevel } = useTrialStatus();
  const writeDisabled = trialAccessLevel === "grace";
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 350);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [dateFilterActive, setDateFilterActive] = useState(true);
  const [viewing, setViewing] = useState<Prescription | null>(null);

  // The template list is only needed by the Templates dialog here (the New prescription page loads its own).
  const templatesApi = usePrescriptionTemplates(profile?.id);
  // The owner always may; staff and doctor logins need the permission (the route and the database check it too).
  const canSeeInsights = erxEnabled && (!isStaff || (can as (k: string) => boolean)("prescriptions.insights"));
  const canManageTemplates = !isStaff || (role === "doctor" && !!myPractitionerId && can("prescriptions.edit"));
  const [templatesOpen, setTemplatesOpen] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkConfirmText, setBulkConfirmText] = useState("");

  const slip = useSlipActions(profile, byId);
  const { openSlip } = slip;

  // A slower, older response (e.g. the page-3 request fired just before a filter reset the
  // pager to page 1) must never overwrite a newer one.
  const loadSeq = useRef(0);
  const load = async () => {
    if (!profile) return;
    const seq = ++loadSeq.current;
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let q = supabase.from("prescriptions").select(RX_LIST_COLUMNS, { count: "exact" }).eq("doctor_id", profile.id);
    if (dateFilterActive) q = q.eq("date", format(selectedDate, "yyyy-MM-dd"));
    if (isMulti && doctorFilter !== ALL_DOCTORS) q = q.eq("practitioner_id", doctorFilter);
    const term = sanitizeSearchTerm(debouncedSearch);
    if (term) {
      const byDoctor = isMulti
        ? practitioners.filter((p) => p.display_name.toLowerCase().includes(term.toLowerCase())).map((p) => p.id)
        : [];
      q = q.or(
        `patient_name.ilike.%${term}%,diagnosis.ilike.%${term}%` + (byDoctor.length ? `,practitioner_id.in.(${byDoctor.join(",")})` : ""),
      );
    }
    // created_at/id break ties so rows with the same date cannot repeat or vanish between pages.
    q = q.order("date", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, to);
    const { data, count, error } = await q;
    if (seq !== loadSeq.current) return;
    if (error) { console.error("Prescriptions load failed:", error.message); return; }
    setPrescriptions((data || []) as Prescription[]);
    setTotalCount(count ?? 0);
  };

  // Bumped only when prescriptions really changed (saved, amended, deleted, another device), so the
  // follow-ups panel is read again then and not on every search, page or date change.
  const [rxVersion, setRxVersion] = useState(0);
  const reload = async () => { await load(); setRxVersion((v) => v + 1); };

  // Reset to page 1 whenever the search term changes underneath the pager.
  useEffect(() => { setPage(1); }, [debouncedSearch, selectedDate, dateFilterActive, doctorFilter]);

  useEffect(() => { load(); }, [profile, debouncedSearch, selectedDate, dateFilterActive, page, isMulti, doctorFilter]);

  // A doctor login opens on their own prescriptions (they can still switch to "All doctors").
  const ownFilterApplied = useRef(false);
  useEffect(() => {
    if (ownFilterApplied.current || !isMulti || !isDoctorLogin || !myPractitionerId) return;
    ownFilterApplied.current = true;
    setDoctorFilter(myPractitionerId);
  }, [isMulti, isDoctorLogin, myPractitionerId]);

  // Prescriptions written, corrected or removed on another device show up here.
  const loadRef = useRef(reload);
  loadRef.current = reload;
  useEffect(() => {
    if (!profile) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase
      .channel(`rx-list-${profile.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "prescriptions", filter: `doctor_id=eq.${profile.id}` },
        () => { clearTimeout(timer); timer = setTimeout(() => loadRef.current(), 300); },
      )
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(channel); };
  }, [profile]);
  useEffect(() => { clearSelection(); }, [debouncedSearch, dateFilterActive, selectedDate, page, doctorFilter]);

  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    if (page > totalPages) setPage(totalPages);
  }, [totalCount, page]);
  // Keep detail view in sync with latest data
  useEffect(() => {
    if (!viewing) return;
    const fresh = prescriptions.find((p) => p.id === viewing.id);
    if (!fresh || fresh === viewing) return;
    // The list rows carry no template JSON: keep what was loaded, then refresh it (the row may
    // have been edited on this or another device). With smart prescribing the open prescription is
    // only replaced by a whole read, so the version shown always belongs to the content shown.
    if (!hasRxDetail(viewing)) setViewing(fresh);
    else if (!erxEnabled) setViewing({ ...fresh, extra: viewing.extra, template_snapshot: viewing.template_snapshot });
    loadViewingDetail(viewing.id);
  }, [prescriptions]);

  // Opens a prescription in the side sheet and loads its template answers/layout (with smart
  // prescribing the whole of it, as it is now). As with the list, a slower, older answer never overwrites a newer one.
  const detailSeq = useRef(0);
  const loadViewingDetail = async (id: string, quiet = false) => {
    const seq = ++detailSeq.current;
    const detail = await (erxEnabled ? fetchCurrentRx(id) : fetchRxDetail(id));
    if (seq !== detailSeq.current) return;
    if (!detail) { if (!quiet) toast.error("Could not load the prescription's template details"); return; }
    setViewing((cur) => (cur && cur.id === id ? { ...cur, ...detail } : cur));
  };
  const openViewing = (rx: Prescription) => {
    setViewing(rx);
    if (!hasRxDetail(rx)) loadViewingDetail(rx.id);
  };

  // The access check can answer after a prescription was opened: read its version and content then.
  useEffect(() => { if (erxEnabled && viewing) loadViewingDetail(viewing.id); }, [erxEnabled]);

  // View and Download build the slip from what the sheet holds. With smart prescribing it is read again
  // first: another device may have amended it since, and an old dose must not be printed.
  const withCurrentRx = (action: (rx: Prescription) => unknown) => async (rx: Prescription) => {
    if (!erxEnabled) { action(rx); return; }
    const current = await fetchCurrentRx(rx.id);
    if (!current) { toast.error("Could not load the prescription. Please try again."); return; }
    setViewing((cur) => (cur?.id === rx.id ? { ...cur, ...current } : cur));
    action({ ...rx, ...current });
  };

  // Downloading, printing, sharing or dispensing marks the open prescription issued, but those actions do not
  // wait for that call. Read the prescription again until it shows, so the badge, the history and "Amend"
  // appear without reopening it. It gives up after a few reads: the action may not have issued anything.
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  useEffect(() => () => { viewingRef.current = null; }, []);
  const refreshAfterIssue = async (id: string) => {
    for (const wait of [0, 700, 2000, 4000]) {
      if (wait) await new Promise((done) => setTimeout(done, wait));
      const open = viewingRef.current;
      if (!erxEnabled || open?.id !== id || open.issued_at) return;
      await loadViewingDetail(id, true);
    }
  };
  const thenRefresh = (action: (rx: Prescription) => Promise<void>) => async (rx: Prescription) => {
    try { await action(rx); } finally { void refreshAfterIssue(rx.id); }
  };
  const handleDispensed = () => {
    void refreshDispense();
    if (viewing) void refreshAfterIssue(viewing.id);
  };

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
    if (writeDisabled) { toast.error("Upgrade to continue editing"); return; }
    const { error } = await supabase.from("prescriptions").delete().in("id", ids);
    if (error) { toast.error(friendlyRxError(error.message) ?? "Could not delete prescriptions"); return; }
    toast.success(`${ids.length} prescription${ids.length === 1 ? "" : "s"} deleted`);
    setBulkDeleteOpen(false);
    setBulkConfirmText("");
    clearSelection();
    void reload();
  };

  // Search now happens server-side in load(), so the current page's rows
  // are already the filtered/paginated result set.
  const filtered = prescriptions;
  const { summary: dispenseSummary, refresh: refreshDispense } = useRxDispenseSummary(prescriptions.map((p) => p.id));
  const allOnPageSelected = filtered.length > 0 && selectedIds.size === filtered.length;
  const selectAllOnPage = () => {
    if (allOnPageSelected) clearSelection();
    else setSelectedIds(new Set(filtered.map((p) => p.id)));
  };

  // Old links (bookmarks, notifications) opened the form on this page with ?new=1: they now go to its own page.
  if (location.search && new URLSearchParams(location.search).get("new") === "1" && can("prescriptions.create")) {
    const old = new URLSearchParams(location.search);
    const next = new URLSearchParams();
    for (const k of ["appointment", "patient", "consult"]) { const v = old.get(k); if (v) next.set(k, v); }
    const qs = next.toString();
    return <Navigate to={`/admin/prescriptions/new${qs ? `?${qs}` : ""}`} replace />;
  }

  return (
    <div
      className={`max-w-6xl mx-auto space-y-5 transition-[padding] duration-150 ${
        selectedIds.size > 0 ? "pb-[calc(10rem+env(safe-area-inset-bottom))] sm:pb-0" : ""
      }`}
    >
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
            <FileText className="h-6 w-6 text-ai-purple" /> Prescriptions
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">{totalCount} total records</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {canSeeInsights && (
          <Button asChild variant="outline">
            <Link to="/admin/prescriptions/insights"><BarChart3 className="h-4 w-4 mr-1" aria-hidden /> Insights</Link>
          </Button>
        )}
        {canManageTemplates && (
          <Button variant="outline" onClick={() => setTemplatesOpen(true)}>
            <LayoutTemplate className="h-4 w-4 mr-1" /> Templates
          </Button>
        )}
        {can("prescriptions.create") && (
          writeDisabled ? (
            <Button className="bg-royal hover:bg-royal/90" disabled title="Upgrade to continue editing">
              <Plus className="h-4 w-4 mr-1" /> New Prescription
            </Button>
          ) : (
            <Button asChild className="bg-royal hover:bg-royal/90">
              <Link to="/admin/prescriptions/new"><Plus className="h-4 w-4 mr-1" /> New Prescription</Link>
            </Button>
          )
        )}
        </div>
      </div>

      {erxEnabled && <AiClinicSwitch />}

      <FollowUpsDue practitionerId={isMulti && doctorFilter !== ALL_DOCTORS ? doctorFilter : null} refreshKey={rxVersion} />

      <PrescriptionList
        dispenseSummary={dispenseSummary}
        prescriptions={filtered}
        totalCount={totalCount}
        page={page}
        onPageChange={setPage}
        isStaff={isStaff}
        isMulti={isMulti}
        byId={byId}
        selectedDate={selectedDate}
        onSelectedDateChange={setSelectedDate}
        dateFilterActive={dateFilterActive}
        onDateFilterActiveChange={setDateFilterActive}
        search={search}
        onSearchChange={setSearch}
        doctorFilter={doctorFilter}
        onDoctorFilterChange={setDoctorFilter}
        selectedIds={selectedIds}
        allOnPageSelected={allOnPageSelected}
        onToggleSelected={toggleSelected}
        onSelectAllOnPage={selectAllOnPage}
        onOpen={openViewing}
      />

      {/* Prescription detail sheet */}
      <PrescriptionDetailSheet
        dispenseSummary={dispenseSummary}
        onDispensed={handleDispensed}
        viewing={viewing}
        onClose={() => setViewing(null)}
        clinicId={profile?.id ?? ""}
        isMulti={isMulti}
        byId={byId}
        can={can}
        canChangeRx={canChangeRx}
        ownerEditsDoctor={ownerEditsDoctor}
        writeDisabled={writeDisabled}
        erxEnabled={erxEnabled}
        onView={withCurrentRx(openSlip)}
        onDownload={withCurrentRx(thenRefresh(slip.downloadPrescriptionDirect))}
        onWhatsApp={thenRefresh(slip.shareOnWhatsApp)}
        onReloadDetail={(id) => void loadViewingDetail(id)}
        onReload={reload}
      />

      {/* Floating bulk action bar */}
      <BulkSelectionBar
        itemLabel="prescription"
        selectedCount={selectedIds.size}
        allOnPageSelected={allOnPageSelected}
        onSelectAll={selectAllOnPage}
        onClear={clearSelection}
        onDeleteClick={() => { setBulkConfirmText(""); setBulkDeleteOpen(true); }}
      />

      {/* Bulk delete confirmation */}
      <BulkDeleteDialog
        open={bulkDeleteOpen}
        onOpenChange={(o) => { setBulkDeleteOpen(o); if (!o) setBulkConfirmText(""); }}
        count={selectedIds.size}
        confirmText={bulkConfirmText}
        onConfirmTextChange={setBulkConfirmText}
        onConfirm={bulkDelete}
      />

      <SlipPreviewDialog
        open={slip.slipOpen}
        onClose={() => {
          slip.setSlipOpen(false);
          if (viewing) void refreshAfterIssue(viewing.id);
        }}
        profile={profile}
        byId={byId}
        prescription={slip.slipPrescription}
        patientPhone={slip.slipPatientPhone}
        onDownload={slip.downloadSlip}
        canViewPrescriptions={can("prescriptions.view")}
        onDispensed={handleDispensed}
      />

      {canManageTemplates && profile && templatesOpen && (
        <Suspense fallback={null}>
        <PrescriptionTemplatesDialog
          open={templatesOpen}
          onOpenChange={setTemplatesOpen}
          api={templatesApi}
          profile={slipDoctor(profile, byId(myPractitionerId))}
          isOwner={!isStaff}
          myPractitionerId={myPractitionerId}
        />
        </Suspense>
      )}

      {/* Off-screen, used only to rasterize a direct "Download" (no visible dialog). */}
      <OffscreenSlip profile={profile} byId={byId} prescription={slip.downloadingPrescription} />
    </div>
  );
};

export default PrescriptionsPage;
