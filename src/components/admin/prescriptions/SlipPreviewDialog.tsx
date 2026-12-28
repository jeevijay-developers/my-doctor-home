import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import PrescriptionShare from "../PrescriptionShare";
import { DispenseButton } from "./DispenseButton";
import PrescriptionSlip, { PrescriptionSlipCard, PrescriptionSlipData, VisitSummary, VitalsSummary } from "../PrescriptionSlip";
import { downloadPdfFromNode } from "@/lib/downloadPdfFromNode";
import { pdfFileName } from "@/lib/pdfFileName";
import { parseMedicineItems } from "@/lib/prescriptionMedicines";
import { parseExtra } from "@/lib/prescriptionTemplate/extra";
import { buildShareMessage, buildWhatsAppUrl, prescriptionShareUrl } from "@/lib/prescriptionShare";
import { announcePrescriptionSend, sendPrescriptionOnWhatsApp } from "@/lib/prescriptionWhatsApp";
import { ensureErxEnabled, issueIfErxOn } from "@/lib/rx/issue";
import { slipDoctor } from "@/lib/practitioners/slipDoctor";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { fetchRxDetail, hasRxDetail, type Prescription } from "./rxShared";
import type { useProfile } from "@/hooks/useProfile";
import type { usePractitioners } from "@/hooks/usePractitioners";

type Profile = ReturnType<typeof useProfile>["profile"];
type ById = ReturnType<typeof usePractitioners>["byId"];

/** Longest a Download waits for the verification code; Print waits less (it is usually warmed when the preview opens). */
const DOWNLOAD_WAIT_MS = 2500;
const PRINT_WAIT_MS = 600;

/** The value of `p`, or null when it has not answered after `ms` (the action then goes ahead without it). */
async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([p, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]);
  clearTimeout(timer);
  return r;
}

// One reservation per clinic + prescription; only a real code is remembered, so a miss is asked again next time.
const reserved = new Map<string, Promise<string | null>>();

/**
 * The prescription's public verification code (smart prescribing only). It is RESERVED, not issued: the code
 * can be printed before the file exists, and the prescription is issued only once it has really left the
 * clinic. Never throws; null when smart prescribing is off or anything fails.
 */
export function reservedCode(clinicId: string, id: string): Promise<string | null> {
  const key = `${clinicId}:${id}`;
  const known = reserved.get(key);
  if (known) return known;
  const job: Promise<string | null> = (async () => {
    try {
      if (!(await ensureErxEnabled(clinicId))) return null;
      // types.ts lags the new RPC, so the call is cast.
      const res = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data?: unknown; error?: unknown } | undefined> })
        .rpc("reserve_verify_code", { _id: id });
      return !res?.error && typeof res?.data === "string" && res.data ? res.data : null;
    } catch {
      return null;
    }
  })();
  reserved.set(key, job);
  void job.then((code) => { if (!code && reserved.get(key) === job) reserved.delete(key); });
  return job;
}

/** Test helper. */
export const clearReservedCodes = () => reserved.clear();

/** Two animation frames: lets React draw the slip with its new code before it is printed or rasterized. */
const nextPaint = () =>
  new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/**
 * State and actions behind the slip preview: View (dialog), Download (off-screen render) and the
 * WhatsApp share. All three build the same slip data from a list/detail row.
 */
export function useSlipActions(profile: Profile, byId: ById) {
  const [slipOpen, setSlipOpen] = useState(false);
  const [slipPrescription, setSlipPrescription] = useState<PrescriptionSlipData | null>(null);
  const [slipPatientPhone, setSlipPatientPhone] = useState<string | null>(null);
  // Mounted off-screen (not in a dialog) just long enough to rasterize for a direct download.
  const [downloadingPrescription, setDownloadingPrescription] = useState<PrescriptionSlipData | null>(null);
  // The slip currently open in the preview (null when closed), to spot that another one was opened meanwhile.
  const openId = useRef<string | null>(null);
  openId.current = slipOpen ? slipPrescription?.id ?? null : null;

  // Shared by the full preview (View) and the direct PDF download (Download):
  // both need the same patient gender/phone + latest visit/vitals lookup.
  const buildSlipData = async (rx: Prescription): Promise<{ data: PrescriptionSlipData; phone: string | null }> => {
    // One round: patient, visit, vitals and (for list rows) the template JSON in parallel.
    const [patientRes, visitRes, vitalsRes, detail] = await Promise.all([
      rx.patient_id
        ? supabase.from("patients").select("gender, phone").eq("id", rx.patient_id).maybeSingle()
        : Promise.resolve({ data: null }),
      rx.visit_id
        ? supabase.from("patient_visits").select("visit_date, reason_for_visit, symptoms").eq("id", rx.visit_id).maybeSingle()
        : Promise.resolve({ data: null }),
      rx.visit_id
        ? supabase.from("patient_vitals").select("blood_pressure, pulse, temperature, respiratory_rate, spo2, height, weight, bmi")
            .eq("visit_id", rx.visit_id).order("recorded_date", { ascending: false }).limit(1).maybeSingle()
        : Promise.resolve({ data: null }),
      hasRxDetail(rx) ? Promise.resolve({ extra: rx.extra, template_snapshot: rx.template_snapshot, verify_code: rx.verify_code ?? null }) : fetchRxDetail(rx.id),
    ]);
    const gender: string | null = patientRes.data?.gender ?? null;
    const phone: string | null = patientRes.data?.phone ?? null;
    const visit = (visitRes.data as VisitSummary) || null;
    const vitals = (vitalsRes.data as VitalsSummary) || null;
    // A stored code is shown only while smart prescribing is on for the clinic (a lapsed clinic's code would not verify).
    const stored = detail?.verify_code;
    const storedCode = stored && profile?.id && (await within(ensureErxEnabled(profile.id), PRINT_WAIT_MS)) ? stored : null;
    return {
      phone,
      data: {
        id: rx.id,
        practitioner_id: rx.practitioner_id ?? null,
        patient_id: rx.patient_id,
        patient_name: rx.patient_name,
        diagnosis: rx.diagnosis,
        medications: rx.medications,
        medicines: parseMedicineItems(rx.medicines),
        advice: rx.advice,
        diet_advice: rx.diet_advice,
        lifestyle_advice: rx.lifestyle_advice,
        follow_up_date: rx.follow_up_date,
        follow_up_instructions: rx.follow_up_instructions,
        date: rx.date,
        patient_age: rx.patient_age,
        patient_weight: rx.patient_weight,
        patient_gender: gender,
        visit,
        vitals,
        extra: parseExtra(detail?.extra),
        template_snapshot: detail?.template_snapshot ?? null,
        ...(storedCode ? { verifyCode: storedCode } : {}),
      },
    };
  };

  // "View" — the full printable/downloadable preview dialog (Print, Download, Share, Close).
  const openSlip = async (rx: Prescription) => {
    const { data, phone } = await buildSlipData(rx);
    setSlipPatientPhone(phone);
    setSlipPrescription(data);
    setSlipOpen(true);
  };

  const downloadPdf = (prescription: PrescriptionSlipData) => downloadPdfFromNode(
    '[data-prescription-slip-print-root] [data-prescription-slip-body]',
    pdfFileName("Prescription", prescription.patient_name, prescription.date),
    {
      multiPage: true,
      headerSelector: '[data-prescription-slip-print-root] [data-prescription-slip-header]',
      footerSelector: '[data-prescription-slip-print-root] [data-prescription-slip-footer]',
      rowSelector: '[data-prescription-slip-print-root] [data-prescription-slip-row]',
    }
  );

  // The code is reserved and put on the slip BEFORE the PDF is made; the prescription is issued only after
  // the file was saved, so a failed download never locks it.
  const downloadSlip = async () => {
    if (!slipPrescription) return;
    const id = slipPrescription.id;
    let shown = slipPrescription;
    if (profile?.id && !shown.verifyCode) {
      const code = await within(reservedCode(profile.id, id), DOWNLOAD_WAIT_MS);
      // The slip was closed or another one opened while waiting: capturing now would save the wrong slip.
      if (openId.current !== id) return;
      if (code) {
        shown = { ...shown, verifyCode: code };
        setSlipPrescription((cur) => (cur?.id === id ? shown : cur));
        await nextPaint();
      }
    }
    if (await downloadPdf(shown)) void issueIfErxOn(profile?.id, id);
  };

  // "Download" — builds the same slip data but renders it off-screen (no dialog) purely
  // to rasterize it for the PDF, exactly like the preview's own Download button does.
  const downloadPrescriptionDirect = async (rx: Prescription) => {
    // The code is asked for while the slip data loads.
    const codeJob = profile?.id ? reservedCode(profile.id, rx.id) : null;
    let { data } = await buildSlipData(rx);
    if (codeJob && !data.verifyCode) {
      const code = await within(codeJob, DOWNLOAD_WAIT_MS);
      if (code) data = { ...data, verifyCode: code };
    }
    setDownloadingPrescription(data);
    await nextPaint();
    try {
      if (await downloadPdf(data)) void issueIfErxOn(profile?.id, rx.id);
    } finally {
      setDownloadingPrescription(null);
    }
  };

  // "WhatsApp Share": same create_prescription_share RPC + prescription_ready template send as
  // PrescriptionShare.tsx (used inside the full preview), reused here as a single action.
  const shareOnWhatsApp = async (rx: Prescription) => {
    let phone: string | null = null;
    if (rx.patient_id) {
      const { data } = await supabase.from("patients").select("phone").eq("id", rx.patient_id).maybeSingle();
      phone = data?.phone ?? null;
    }
    const { data, error } = await supabase.rpc("create_prescription_share" as any, { _prescription_id: rx.id });
    const token = (data as { token?: string } | null)?.token;
    if (error || !token) {
      toast.error(practitionerErrorMessage(error?.message ?? (data as { error?: string } | null)?.error) ?? "Could not create the share link");
      return;
    }
    void issueIfErxOn(profile?.id, rx.id); // the link exists, so the prescription is out
    const link = prescriptionShareUrl(window.location.origin, token);
    const doctorName = slipDoctor(profile, byId(rx.practitioner_id))?.full_name || "";
    const manualUrl = buildWhatsAppUrl(phone, buildShareMessage({ patientName: rx.patient_name, doctorName, link }));
    announcePrescriptionSend(await sendPrescriptionOnWhatsApp(rx.id, token), manualUrl);
  };

  return {
    slipOpen, setSlipOpen, slipPrescription, slipPatientPhone, downloadingPrescription,
    openSlip, downloadSlip, downloadPrescriptionDirect, shareOnWhatsApp,
  };
}

type DialogProps = {
  open: boolean;
  onClose: () => void;
  profile: Profile;
  byId: ById;
  prescription: PrescriptionSlipData | null;
  patientPhone: string | null;
  onDownload: () => void;
  canViewPrescriptions: boolean;
  onDispensed?: () => void;
};

/** The View preview dialog (Print, Download, Share, Dispense) plus the off-screen render used by a direct Download. */
export const SlipPreviewDialog = ({
  open, onClose, profile, byId, prescription, patientPhone, onDownload, canViewPrescriptions, onDispensed,
}: DialogProps) => {
  // The slip and its share name the prescription's author doctor (clinic details stay the clinic's).
  const slipProfile = slipDoctor(profile, byId(prescription?.practitioner_id));

  // Printing this slip issues the prescription, as soon as the print is requested: a cancelled print cannot
  // be told apart, and a correction goes through an amendment. window.print() fires beforeprint, and
  // PrescriptionSlip marks the body for its own print, so other prints (a bill, the browser menu) do not count.
  const clinicId = profile?.id;
  const prescriptionId = prescription?.id;
  // Smart prescribing: the code is reserved as soon as the preview opens, so Print rarely has to wait for it.
  useEffect(() => {
    if (open && clinicId && prescriptionId) void reservedCode(clinicId, prescriptionId);
  }, [open, clinicId, prescriptionId]);
  const [printCode, setPrintCode] = useState<{ id: string; code: string } | null>(null);
  const shown = prescription && !prescription.verifyCode && printCode && printCode.id === prescription.id
    ? { ...prescription, verifyCode: printCode.code }
    : prescription;
  const beforePrint = async () => {
    if (!clinicId || !prescription || shown?.verifyCode) return;
    const code = await within(reservedCode(clinicId, prescription.id), PRINT_WAIT_MS);
    if (code) {
      setPrintCode({ id: prescription.id, code });
      await nextPaint();
    }
  };
  useEffect(() => {
    if (!open) return;
    const onPrint = () => {
      if (document.body.classList.contains("printing-prescription-slip")) void issueIfErxOn(clinicId, prescriptionId);
    };
    window.addEventListener("beforeprint", onPrint);
    return () => window.removeEventListener("beforeprint", onPrint);
  }, [open, clinicId, prescriptionId]);

  return (
      <PrescriptionSlip
        open={open}
        onClose={onClose}
        profile={slipProfile}
        prescription={shown}
        onDownload={onDownload}
        onBeforePrint={beforePrint}
        hideShare
        shareSlot={
          prescription?.id && canViewPrescriptions ? (
            <>
              <PrescriptionShare
                key={prescription.id}
                prescriptionId={prescription.id}
                patientName={prescription.patient_name}
                patientPhone={patientPhone}
                doctorName={slipProfile?.full_name || ""}
              />
              <DispenseButton
                prescriptionId={prescription.id}
                medicines={prescription.medicines}
                onDispensed={() => onDispensed?.()}
              />
            </>
          ) : undefined
        }
      />
  );
};

/** Off-screen, used only to rasterize a direct "Download" (no visible dialog). */
export const OffscreenSlip = ({ profile, byId, prescription }: { profile: Profile; byId: ById; prescription: PrescriptionSlipData | null }) =>
  prescription ? (
    <div style={{ position: "fixed", left: "-9999px", top: 0, pointerEvents: "none" }} aria-hidden="true">
      <div data-prescription-slip-print-root>
        <PrescriptionSlipCard profile={slipDoctor(profile, byId(prescription.practitioner_id))} prescription={prescription} />
      </div>
    </div>
  ) : null;
