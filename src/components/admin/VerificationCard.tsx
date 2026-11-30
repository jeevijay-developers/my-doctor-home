import { useEffect, useState } from "react";
import { BadgeCheck, Clock, Loader2, ShieldAlert, ShieldQuestion } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  STATUS_LABEL, canSubmitVerification, parseVerificationStatus, validateCertificate,
  validateSubmission, verificationErrorMessage,
} from "@/lib/doctorVerification";

type VerifyFields = { verification_status?: string | null; medical_council?: string | null; registration_number?: string | null };
type Loose = {
  from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: { note?: string | null } | null }> } } };
  rpc: (n: string, a: object) => Promise<{ error: { message: string } | null }>;
};

// Owner-facing: ask our team to check the registration number. The check is manual (no official
// registry API exists), so the copy never says "government verified".
const VerificationCard = () => {
  const { profile, refetch, role } = useProfile();
  const f = (profile ?? {}) as VerifyFields;
  const status = parseVerificationStatus(f.verification_status);
  const [council, setCouncil] = useState(f.medical_council ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setCouncil(f.medical_council ?? ""); }, [f.medical_council]);

  useEffect(() => {
    if (status !== "rejected" || !profile?.id) { setNote(null); return; }
    let live = true;
    (supabase as unknown as Loose)
      .from("doctor_verifications").select("note").eq("doctor_id", profile.id).maybeSingle()
      .then(({ data }) => { if (live) setNote(data?.note ?? null); });
    return () => { live = false; };
  }, [status, profile?.id]);

  if (!profile || role !== "owner" || f.verification_status === undefined) return null;

  const submit = async () => {
    setError(null);
    const check = validateSubmission({ registrationNumber: f.registration_number, council });
    if (!check.ok) { setError(check.errors.registration ?? check.errors.council ?? null); return; }
    if (file) {
      const fileError = validateCertificate(file);
      if (fileError) { setError(fileError); return; }
    }
    setBusy(true);
    try {
      let path: string | null = null;
      if (file) {
        const ext = (file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
        path = `${profile.id}/registration-${Date.now()}.${ext}`;
        const up = await supabase.storage.from("doctor-verification").upload(path, file, { contentType: file.type });
        if (up.error) throw up.error;
      }
      const { error: rpcError } = await (supabase as unknown as Loose)
        .rpc("submit_verification_request", { _council: council.trim(), _certificate_path: path });
      if (rpcError) throw rpcError;
      toast({ title: "Sent for review", description: "Our team will check your details." });
      setFile(null);
      await refetch();
    } catch (e) {
      setError(verificationErrorMessage((e as { message?: string })?.message));
    } finally {
      setBusy(false);
    }
  };

  const Icon = status === "verified" ? BadgeCheck : status === "pending" ? Clock : status === "rejected" ? ShieldAlert : ShieldQuestion;

  return (
    <Card data-testid="verification-card">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="h-4 w-4 text-royal" aria-hidden="true" />
          Registration verification
          <span className="ml-auto text-xs font-medium text-muted-foreground" data-testid="verification-status">{STATUS_LABEL[status]}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status === "verified" && (
          <p>Our team checked your registration details. Patients see a "Registration verified by Doctylia" badge on your website. If you change your registration number or council, the badge is removed until it is checked again.</p>
        )}
        {status === "pending" && <p>Your details are with our team. We will notify you here once they are checked.</p>}
        {status === "rejected" && (
          <p role="alert" className="text-destructive">
            We could not verify your registration{note ? `: ${note}` : "."} You can correct your details and send them again.
          </p>
        )}
        {status === "unverified" && (
          <p className="text-muted-foreground">
            Show patients that your registration was checked. Our team looks at your registration number, council and an optional copy of your certificate. This is a manual check by Doctylia, not an official registry lookup.
          </p>
        )}

        {canSubmitVerification(status) && (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="verify-reg">Registration number</Label>
              <Input id="verify-reg" value={f.registration_number ?? ""} readOnly aria-describedby="verify-reg-hint" />
              <p id="verify-reg-hint" className="text-xs text-muted-foreground">Change this in your profile.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="verify-council">Medical council</Label>
              <Input id="verify-council" value={council} maxLength={120} placeholder="e.g. Delhi Medical Council or NMC"
                onChange={(e) => setCouncil(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="verify-file">Registration certificate (optional, PDF or image, up to 10 MB)</Label>
              <Input id="verify-file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-xs text-muted-foreground">Only our review team can open this file. It is never shown on your website.</p>
            </div>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            <Button onClick={submit} disabled={busy} size="sm">
              {busy && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {status === "rejected" ? "Send again for review" : "Send for review"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default VerificationCard;
