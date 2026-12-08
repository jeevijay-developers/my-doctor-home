import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { FileText, LayoutTemplate } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { format } from "date-fns";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { PAGE_SIZE } from "@/components/shared/PaginationBar";
import BulkSelectionBar from "./BulkSelectionBar";
import { usePractitioners } from "@/hooks/usePractitioners";
import { ALL_DOCTORS } from "./PractitionerSelect";
import { slipDoctor } from "@/lib/practitioners/slipDoctor";
import { usePrescriptionTemplates } from "@/hooks/usePrescriptionTemplates";
import PrescriptionForm from "./prescriptions/PrescriptionForm";
import PrescriptionList, { BulkDeleteDialog } from "./prescriptions/PrescriptionList";
import { useRxDispenseSummary } from "@/hooks/useRxDispenseSummary";
import PrescriptionDetailSheet from "./prescriptions/PrescriptionDetailSheet";
import { OffscreenSlip, SlipPreviewDialog, useSlipActions } from "./prescriptions/SlipPreviewDialog";
import { RX_LIST_COLUMNS, fetchRxDetail, hasRxDetail, sanitizeSearchTerm, type Prescription } from "./prescriptions/rxShared";
const PrescriptionTemplatesDialog = lazy(() => import("./prescription-template/PrescriptionTemplatesDialog"));

const PrescriptionsPage = () => {
  const { profile, isStaff, can, role, myPractitionerId } = useProfile();
  const { isMulti, byId, practitioners } = usePractitioners();
  // A doctor login writes as themselves only (RLS enforces it; the database fills the author in).
  // Everyone else who may write a prescription (the owner, reception) names the prescribing doctor
  // explicitly: the owner has their own doctor row too, so "the caller" is NOT a safe default.
  const isDoctorLogin = role === "doctor" && !!myPractitionerId;
  const needsDoctorPick = isMulti && !isDoctorLogin;
  // RLS is the real guard: in a multi-doctor clinic only the author or the owner may change a prescription.
  // Only the owner may re-assign a prescription to another doctor (RLS refuses a doctor login).
  const ownerEditsDoctor = isMulti && role === "owner";
  const canChangeRx = (rx: Prescription) =>
    !isMulti || role === "owner" || (!!myPractitionerId && rx.practitioner_id === myPractitionerId);
  const [doctorFilter, setDoctorFilter] = useState<string>(ALL_DOCTORS);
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

  // Prescription templates: which layout and extra fields a new prescription uses. A clinic with
  // no templates (or whose templates failed to load) always uses the standard slip.
  const templatesApi = usePrescriptionTemplates(profile?.id);
  const { templates } = templatesApi;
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
  const loadRef = useRef(load);
  loadRef.current = load;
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
    // have been edited on this or another device).
    setViewing(hasRxDetail(viewing) ? { ...fresh, extra: viewing.extra, template_snapshot: viewing.template_snapshot } : fresh);
    loadViewingDetail(viewing.id);
  }, [prescriptions]);

  // Opens a prescription in the side sheet and loads its template answers/layout.
  const loadViewingDetail = async (id: string) => {
    const detail = await fetchRxDetail(id);
    if (!detail) { toast.error("Could not load the prescription's template details"); return; }
    setViewing((cur) => (cur && cur.id === id ? { ...cur, ...detail } : cur));
  };
  const openViewing = (rx: Prescription) => {
    setViewing(rx);
    if (!hasRxDetail(rx)) loadViewingDetail(rx.id);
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
    if (error) { toast.error("Could not delete prescriptions"); return; }
    toast.success(`${ids.length} prescription${ids.length === 1 ? "" : "s"} deleted`);
    setBulkDeleteOpen(false);
    setBulkConfirmText("");
    clearSelection();
    load();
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
        {canManageTemplates && (
          <Button variant="outline" onClick={() => setTemplatesOpen(true)}>
            <LayoutTemplate className="h-4 w-4 mr-1" /> Templates
          </Button>
        )}
        {can("prescriptions.create") && (
          <PrescriptionForm
            profile={profile}
            myPractitionerId={myPractitionerId}
            needsDoctorPick={needsDoctorPick}
            isMulti={isMulti}
            byId={byId}
            templates={templates}
            writeDisabled={writeDisabled}
            onReload={load}
            onOpenSlip={openSlip}
          />
        )}
        </div>
      </div>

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
        onDispensed={() => void refreshDispense()}
        viewing={viewing}
        onClose={() => setViewing(null)}
        clinicId={profile?.id ?? ""}
        isMulti={isMulti}
        byId={byId}
        can={can}
        canChangeRx={canChangeRx}
        ownerEditsDoctor={ownerEditsDoctor}
        writeDisabled={writeDisabled}
        onView={openSlip}
        onDownload={slip.downloadPrescriptionDirect}
        onWhatsApp={slip.shareOnWhatsApp}
        onReloadDetail={loadViewingDetail}
        onReload={load}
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
        onClose={() => slip.setSlipOpen(false)}
        profile={profile}
        byId={byId}
        prescription={slip.slipPrescription}
        patientPhone={slip.slipPatientPhone}
        onDownload={slip.downloadSlip}
        canViewPrescriptions={can("prescriptions.view")}
        onDispensed={() => void refreshDispense()}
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
