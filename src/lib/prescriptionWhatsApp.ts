import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

/** What happened when we asked the server to send the approved `prescription_ready` template. */
export type PrescriptionSendOutcome =
  | { kind: "sent" }
  | { kind: "simulated" }
  | { kind: "no_phone" }
  | { kind: "failed"; reason: string };

/**
 * Sends the WhatsApp template from Doctylia's business number (edge function
 * send-whatsapp-notification). Never throws: any problem comes back as an outcome so the
 * caller can offer the manual wa.me link instead.
 */
export async function sendPrescriptionOnWhatsApp(prescriptionId: string, shareToken: string): Promise<PrescriptionSendOutcome> {
  try {
    const { data, error } = await supabase.functions.invoke("send-whatsapp-notification", {
      body: { template_name: "prescription_ready", prescription_id: prescriptionId, share_token: shareToken },
    });
    if (error) {
      let body: { error?: string; message?: string } | null = null;
      try {
        body = await (error as { context?: Response }).context?.json();
      } catch { /* not JSON */ }
      if (body?.error === "NO_PHONE") return { kind: "no_phone" };
      return { kind: "failed", reason: body?.message || body?.error || "the message service is unavailable" };
    }
    const status = (data as { status?: string } | null)?.status;
    if (status === "sent") return { kind: "sent" };
    if (status === "simulated") return { kind: "simulated" };
    return { kind: "failed", reason: (data as { error?: string } | null)?.error || "WhatsApp did not accept the message" };
  } catch (e) {
    return { kind: "failed", reason: e instanceof Error ? e.message : "network error" };
  }
}

/**
 * Tells the clinic what happened. Whenever the patient did not actually get the message, the
 * toast offers "Open WhatsApp" with the old prefilled wa.me link (a click, so it is not a
 * blocked popup).
 */
export function announcePrescriptionSend(outcome: PrescriptionSendOutcome, manualUrl: string) {
  const openWhatsApp = { label: "Open WhatsApp", onClick: () => { window.open(manualUrl, "_blank", "noopener"); } };
  switch (outcome.kind) {
    case "sent":
      toast.success("Prescription link sent to the patient on WhatsApp");
      return;
    case "simulated":
      toast.info("Test mode: the WhatsApp message was simulated, not delivered.", { action: openWhatsApp });
      return;
    case "no_phone":
      toast.warning("No valid WhatsApp number saved for this patient. Send the link yourself.", { action: openWhatsApp });
      return;
    case "failed":
      toast.warning(`Could not send it automatically (${outcome.reason}). Send the link yourself.`, { action: openWhatsApp });
      return;
  }
}
