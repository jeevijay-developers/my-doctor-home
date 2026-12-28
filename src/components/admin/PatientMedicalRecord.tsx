import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useCanWriteRx, writeRxUrl } from "@/lib/rx/writeRxLink";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import PatientDoctorChips from "./PatientDoctorChips";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import { ArrowLeft, FilePlus2, Mail, Phone, Cake, VenetianMask, CalendarClock, Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Loader2 } from "lucide-react";
import LockedFeatureCard from "./LockedFeatureCard";
import { invalidatePatientRecord } from "@/lib/adminQuery";

import OverviewTab from "./medical-records/OverviewTab";
const MedicalHistoryTab = lazy(() => import("./medical-records/MedicalHistoryTab"));
const MedicationsTab = lazy(() => import("./medical-records/MedicationsTab"));
const AllergiesTab = lazy(() => import("./medical-records/AllergiesTab"));
const VisitsTab = lazy(() => import("./medical-records/VisitsTab"));
const DocumentsTab = lazy(() => import("./medical-records/DocumentsTab"));
const TimelineTab = lazy(() => import("./medical-records/TimelineTab"));
const CheckupReminderTab = lazy(() => import("./medical-records/CheckupReminderTab"));

type Patient = {
  id: string; name: string; phone: string; email: string | null;
  age: number | null; gender: string | null; last_visit: string | null; total_visits: number;
};

// The visible tab bar was removed — navigation into each section now only
// happens by clicking its Overview sub-card, so every non-Overview section
// needs its own explicit way back rather than relying on a persistent
// tab strip.
const BackToOverview = ({ onClick }: { onClick: () => void }) => (
  <Button variant="ghost" size="sm" className="h-8 text-xs -ml-2 mb-3" onClick={onClick}>
    <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back to Overview
  </Button>
);

const tabFallback = <Skeleton className="h-48 w-full" />;

const PatientMedicalRecord = () => {
  const { patientId } = useParams<{ patientId: string }>();
  const navigate = useNavigate();
  const { profile, role } = useProfile();
  const { isMulti } = usePractitioners();
  const canWriteRx = useCanWriteRx();
  const { hasFeature, loading: planLoading } = useFeatureAccess();
  const isPremium = hasFeature(FEATURE_KEYS.PATIENT_RECORDS);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [loading, setLoading] = useState(true);
  // Doctors who have seen this patient (multi-doctor clinics). Best effort: the header works without it.
  const [seenBy, setSeenBy] = useState<string[]>([]);
  const [seenLast, setSeenLast] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("overview");
  const [refreshKey, setRefreshKey] = useState(0);
  // Any change on a tab can show on others (Overview, Timeline): drop this patient's cached tabs.
  const bump = useCallback(() => {
    if (patientId) invalidatePatientRecord(patientId);
    setRefreshKey((k) => k + 1);
  }, [patientId]);
  // Opening a record always starts from fresh data (a prescription or appointment may have been
  // added elsewhere since); the cache then only saves refetches while moving between its tabs.
  useEffect(() => { if (patientId) invalidatePatientRecord(patientId); }, [patientId]);

  useEffect(() => {
    const load = async () => {
      if (!profile || !patientId) return;
      setLoading(true);
      const { data } = await supabase.from("patients").select("id, name, phone, email, age, gender, last_visit, total_visits").eq("id", patientId).eq("doctor_id", profile.id).maybeSingle();
      setPatient(data as Patient | null);
      setLoading(false);
    };
    load();
  }, [profile, patientId]);

  useEffect(() => {
    if (!isMulti || !profile || !patientId) { setSeenBy([]); setSeenLast(null); return; }
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.from("patients_with_doctors").select("practitioner_ids, last_practitioner_id").eq("id", patientId).eq("doctor_id", profile.id).maybeSingle();
      const row = data as { practitioner_ids?: string[] | null; last_practitioner_id?: string | null } | null;
      if (!cancelled) { setSeenBy(error ? [] : (row?.practitioner_ids ?? [])); setSeenLast(error ? null : (row?.last_practitioner_id ?? null)); }
    })();
    return () => { cancelled = true; };
  }, [isMulti, profile, patientId, refreshKey]);

  // A doctor login opening a patient's record in a multi-doctor clinic is written to the
  // clinical access log, once per patient opened (the database ignores it in shared mode).
  const loggedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isMulti || role !== "doctor" || !patientId || loggedFor.current === patientId) return;
    loggedFor.current = patientId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    // supabase-js answers { error } rather than throwing. A failed write is retried once after a
    // moment; if that fails too the guard is cleared so the next open of this record tries again.
    const send = async (retry: boolean) => {
      let failure: unknown = null;
      try {
        const { error } = await supabase.rpc("log_clinical_access", { _patient_id: patientId });
        failure = error;
      } catch (e) {
        failure = e;
      }
      if (!failure) return;
      console.error("Could not record clinical access:", failure);
      if (cancelled) { if (loggedFor.current === patientId) loggedFor.current = null; return; }
      if (retry) timer = setTimeout(() => { void send(false); }, 2000);
      else if (loggedFor.current === patientId) loggedFor.current = null;
    };
    void send(true);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      // Unmounted before it was confirmed (e.g. a retry still pending): let the next open try again.
      if (timer && loggedFor.current === patientId) loggedFor.current = null;
    };
  }, [isMulti, role, patientId]);

  if (planLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }

  if (!isPremium) {
    return (
      <div className="max-w-3xl mx-auto">
        <LockedFeatureCard
          featureName="Patient Medical Records"
          description="Open a patient's full medical history, prescriptions, documents and visit timeline. Available on Premium."
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }

  if (!patient || !profile) {
    return (
      <div className="max-w-3xl mx-auto text-center py-24">
        <p className="text-muted-foreground font-medium">Patient not found</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate("/admin/patients")}>
          <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to Patients
        </Button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <Button variant="ghost" size="sm" className="h-8 text-xs -ml-2" onClick={() => navigate("/admin/patients")}>
        <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back to Patients
      </Button>

      <div className="bg-card border border-border/60 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="w-14 h-14 rounded-full bg-teal/10 flex items-center justify-center text-xl font-bold text-teal flex-shrink-0">
          {patient.name?.charAt(0)?.toUpperCase() || "P"}
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="font-heading font-bold text-xl text-primary">{patient.name}</h1>
          <p className="text-xs text-muted-foreground mt-0.5">Medical Record</p>
          <PatientDoctorChips ids={seenBy} lastId={seenLast} max={4} className="mt-1.5" />
          {canWriteRx && writeRxUrl({ patientId: patient.id }) && (
            <Button size="sm" variant="outline" className="h-8 text-xs mt-2" asChild>
              <Link to={writeRxUrl({ patientId: patient.id })!}><FilePlus2 className="h-3.5 w-3.5 mr-1" /> Write prescription</Link>
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-muted-foreground"><Phone className="h-3.5 w-3.5" /> {patient.phone}</div>
          <div className="flex items-center gap-1.5 text-muted-foreground"><Mail className="h-3.5 w-3.5" /> {patient.email || "—"}</div>
          <div className="flex items-center gap-1.5 text-muted-foreground"><Cake className="h-3.5 w-3.5" /> {patient.age ? `${patient.age} yrs` : "—"}</div>
          <div className="flex items-center gap-1.5 text-muted-foreground"><VenetianMask className="h-3.5 w-3.5" /> {patient.gender || "—"}</div>
          <div className="flex items-center gap-1.5 text-muted-foreground"><CalendarClock className="h-3.5 w-3.5" /> Last visit: {patient.last_visit || "—"}</div>
          <div className="flex items-center gap-1.5 text-muted-foreground"><Activity className="h-3.5 w-3.5" /> {patient.total_visits} total visits</div>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
        <TabsContent value="overview"><OverviewTab patientId={patient.id} refreshKey={refreshKey} onNavigate={setActiveTab} /></TabsContent>
        <TabsContent value="history">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><MedicalHistoryTab patientId={patient.id} doctorId={profile.id} onChange={bump} /></Suspense>
        </TabsContent>
        <TabsContent value="medications">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><MedicationsTab patientId={patient.id} doctorId={profile.id} onChange={bump} /></Suspense>
        </TabsContent>
        <TabsContent value="allergies">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><AllergiesTab patientId={patient.id} doctorId={profile.id} onChange={bump} /></Suspense>
        </TabsContent>
        <TabsContent value="visits">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><VisitsTab patientId={patient.id} doctorId={profile.id} patientPhone={patient.phone} onChange={bump} /></Suspense>
        </TabsContent>
        <TabsContent value="documents">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><DocumentsTab patientId={patient.id} doctorId={profile.id} onChange={bump} /></Suspense>
        </TabsContent>
        <TabsContent value="timeline">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><TimelineTab patientId={patient.id} /></Suspense>
        </TabsContent>
        <TabsContent value="checkup-reminder">
          <BackToOverview onClick={() => setActiveTab("overview")} />
          <Suspense fallback={tabFallback}><CheckupReminderTab patientId={patient.id} doctorId={profile.id} onChange={bump} /></Suspense>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default PatientMedicalRecord;
