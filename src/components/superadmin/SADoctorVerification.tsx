import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatIstDate } from "@/lib/istDate";
import {
  NOTE_MAX, STATUS_LABEL, canReview, parseVerificationStatus, validateReview, verificationErrorMessage,
  type ReviewDecision,
} from "@/lib/doctorVerification";

type Row = {
  doctor_id: string; full_name: string | null; clinic_name: string | null; city: string | null;
  registration_number: string | null; medical_council: string | null; verification_status: string;
  certificate_path: string | null; submitted_at: string | null; reviewed_at: string | null; note: string | null;
};

type Props = { doctorId?: string; canManage: boolean };

type Rpc = (n: string, a?: object) => Promise<{ data: unknown; error: { message: string } | null }>;
const rpc: Rpc = (n, a) => (supabase as unknown as { rpc: Rpc }).rpc(n, a);

// Without doctorId: the queue of pending requests. With doctorId: that one doctor's record.
const SADoctorVerification = ({ doctorId, canManage }: Props) => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await rpc("list_verification_requests", { _doctor_id: doctorId ?? null });
    if (error) { setLoadError(true); return; }
    setLoadError(false);
    setRows((data as Row[]) ?? []);
  }, [doctorId]);

  useEffect(() => { void load(); }, [load]);

  const openCertificate = async (path: string) => {
    const { data, error } = await supabase.storage.from("doctor-verification").createSignedUrl(path, 120);
    if (error || !data?.signedUrl) { toast({ title: "Could not open the certificate", variant: "destructive" }); return; }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const decide = async (row: Row, decision: ReviewDecision) => {
    const note = notes[row.doctor_id] ?? "";
    const problem = validateReview(decision, note);
    if (problem) { setErrors((e) => ({ ...e, [row.doctor_id]: problem })); return; }
    setErrors((e) => ({ ...e, [row.doctor_id]: "" }));
    setBusyId(row.doctor_id);
    const { error } = await rpc("review_doctor_verification", { _doctor_id: row.doctor_id, _decision: decision, _note: note.trim() || null });
    setBusyId(null);
    if (error) { setErrors((e) => ({ ...e, [row.doctor_id]: verificationErrorMessage(error.message) })); return; }
    toast({ title: decision === "verified" ? "Marked as verified" : "Request rejected" });
    await load();
  };

  return (
    <Card data-testid="sa-doctor-verification">
      <CardHeader className="pb-3"><CardTitle className="text-base">{doctorId ? "Registration verification" : "Registration verification requests"}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {loadError && <p className="text-destructive">Could not load verification requests.</p>}
        {rows === null && !loadError && <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading" />}
        {rows?.length === 0 && <p className="text-muted-foreground">No pending requests.</p>}
        {rows?.map((r) => {
          const status = parseVerificationStatus(r.verification_status);
          const actions = (["verified", "rejected"] as const).filter((d) => canReview(status, d));
          return (
            <div key={r.doctor_id} className="rounded-lg border p-3 space-y-2" data-testid="verification-row">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{r.full_name || "Unnamed doctor"}</span>
                <span className="text-xs text-muted-foreground">{[r.clinic_name, r.city].filter(Boolean).join(", ")}</span>
                <span className="ml-auto text-xs font-medium">{STATUS_LABEL[status]}</span>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <div><dt className="inline text-muted-foreground">Registration number: </dt><dd className="inline">{r.registration_number || "Not set"}</dd></div>
                <div><dt className="inline text-muted-foreground">Council: </dt><dd className="inline">{r.medical_council || "Not set"}</dd></div>
                {r.submitted_at && <div><dt className="inline text-muted-foreground">Submitted: </dt><dd className="inline">{formatIstDate(r.submitted_at)}</dd></div>}
                {r.note && <div><dt className="inline text-muted-foreground">Last note: </dt><dd className="inline">{r.note}</dd></div>}
              </dl>
              {r.certificate_path
                ? <Button variant="outline" size="sm" onClick={() => openCertificate(r.certificate_path!)}>View certificate</Button>
                : <p className="text-xs text-muted-foreground">No certificate uploaded.</p>}
              {canManage && actions.length > 0 && (
                <div className="space-y-2">
                  <Textarea aria-label="Note to the doctor" rows={2} maxLength={NOTE_MAX}
                    placeholder="Note to the doctor (required to reject)"
                    value={notes[r.doctor_id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.doctor_id]: e.target.value }))} />
                  {errors[r.doctor_id] && <p role="alert" className="text-xs text-destructive">{errors[r.doctor_id]}</p>}
                  <div className="flex gap-2">
                    {actions.includes("verified") && <Button size="sm" disabled={busyId === r.doctor_id} onClick={() => decide(r, "verified")}>Approve</Button>}
                    {actions.includes("rejected") && (
                      <Button size="sm" variant="destructive" disabled={busyId === r.doctor_id} onClick={() => decide(r, "rejected")}>
                        {status === "verified" ? "Revoke" : "Reject"}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
};

export default SADoctorVerification;
