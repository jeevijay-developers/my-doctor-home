import { useCallback, useEffect, useState } from "react";
import { MessageCircle, Ban } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import {
  buildShareMessage, buildWhatsAppUrl, prescriptionShareUrl, whatsappNumber,
} from "@/lib/prescriptionShare";
import { useProfile } from "@/hooks/useProfile";
import { issueIfErxOn } from "@/lib/rx/issue";
import { announcePrescriptionSend, sendPrescriptionOnWhatsApp } from "@/lib/prescriptionWhatsApp";

type ShareRow = {
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  view_count: number;
  first_viewed_at: string | null;
};

type Props = {
  prescriptionId: string;
  patientName: string;
  /** The phone saved on the patient record (filled in when the appointment was booked). */
  patientPhone: string | null;
  doctorName: string;
  /** Only the latest link's status and Revoke, for a screen that has its own share button. */
  statusOnly?: boolean;
  /** Change it to read the status again (a link was made elsewhere). */
  refreshKey?: number;
};

const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

const statusText = (s: ShareRow | null): string | null => {
  if (!s) return null;
  if (s.revoked_at) return "Link revoked";
  if (new Date(s.expires_at) < new Date()) return `Link expired ${fmt(s.expires_at)}`;
  const seen = s.view_count > 0 ? `Viewed by patient${s.first_viewed_at ? ` on ${fmt(s.first_viewed_at)}` : ""}` : "Not opened yet";
  return `Shared ${fmt(s.created_at)} · ${seen}`;
};

// Share is always a deliberate click: it makes a private link and sends it to the patient's
// saved number as the approved WhatsApp template. Nothing is sent without that click.
const PrescriptionShare = ({ prescriptionId, patientName, patientPhone, doctorName, statusOnly, refreshKey }: Props) => {
  const [latest, setLatest] = useState<ShareRow | null>(null);
  const [busy, setBusy] = useState(false);
  const { profile } = useProfile(); // the clinic, also for a staff login

  const loadStatus = useCallback(async () => {
    const { data } = await supabase
      .from("prescription_shares" as any)
      .select("created_at, expires_at, revoked_at, view_count, first_viewed_at")
      .eq("prescription_id", prescriptionId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setLatest((data as unknown as ShareRow) ?? null);
  }, [prescriptionId]);

  useEffect(() => { loadStatus(); }, [loadStatus, refreshKey]);

  const createToken = async (): Promise<string | null> => {
    const { data, error } = await supabase.rpc("create_prescription_share" as any, { _prescription_id: prescriptionId });
    const token = (data as { token?: string } | null)?.token;
    if (error || !token) {
      const raw = error?.message ?? (data as { error?: string } | null)?.error;
      toast.error(practitionerErrorMessage(raw) ?? "Could not create the share link");
      return null;
    }
    return token;
  };

  // One click makes the private link and sends the approved WhatsApp template from Doctylia's
  // business number. If the patient did not actually get it (test mode, no number, an error),
  // the toast offers the prefilled wa.me chat instead.
  const shareOnWhatsApp = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const token = await createToken();
      if (!token) return;
      void issueIfErxOn(profile?.id, prescriptionId); // the link exists, so the prescription is out
      const link = prescriptionShareUrl(window.location.origin, token);
      const manualUrl = buildWhatsAppUrl(patientPhone, buildShareMessage({ patientName, doctorName, link }));
      announcePrescriptionSend(await sendPrescriptionOnWhatsApp(prescriptionId, token), manualUrl);
      await loadStatus();
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    const { error } = await supabase.rpc("revoke_prescription_share" as any, { _prescription_id: prescriptionId });
    if (error) { toast.error(practitionerErrorMessage(error.message) ?? "Could not revoke the link"); return; }
    toast.success("Link revoked");
    await loadStatus();
  };

  const active = latest && !latest.revoked_at && new Date(latest.expires_at) >= new Date();
  const hasNumber = whatsappNumber(patientPhone) !== null;
  const text = statusText(latest);

  const revokeButton = active && (
    <Button variant="ghost" onClick={revoke} className="gap-1.5 text-destructive hover:text-destructive">
      <Ban className="h-4 w-4" /> Revoke
    </Button>
  );
  const status = (
    <p aria-live="polite" className="text-[11px] text-muted-foreground">{text}</p>
  );

  if (statusOnly) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-prescription-share>
        {status}
        {revokeButton}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-1 mr-auto" data-prescription-share>
      <div className="flex flex-wrap gap-2">
        <Button onClick={shareOnWhatsApp} disabled={busy} className="gap-1.5 bg-[#25D366] hover:bg-[#1ebe5b] text-white">
          <MessageCircle className="h-4 w-4" /> Share on WhatsApp
        </Button>
        {revokeButton}
      </div>
      {!hasNumber && (
        <p className="text-[11px] text-warning">No valid phone saved for this patient. You will be offered WhatsApp to choose the contact yourself.</p>
      )}
      {status}
    </div>
  );
};

export default PrescriptionShare;
