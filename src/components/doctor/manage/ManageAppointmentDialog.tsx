import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { CalendarCheck, Users, Loader2, BellRing, FileText, Receipt, Download, Eye, MonitorPlay } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDoctorData } from "@/contexts/DoctorContext";
import { clinicToday } from "@/lib/queue";
import { normalizeBookingToken } from "@/lib/bookingToken";
import VideoConsultationCard from "@/components/VideoConsultationCard";
import AppointmentSlip from "@/components/doctor/AppointmentSlip";
import PaymentSlip from "@/components/doctor/PaymentSlip";
import { downloadPdfFromNode } from "@/lib/downloadPdfFromNode";
import { pdfFileName } from "@/lib/pdfFileName";
import { paymentSummary, queueWaitMinutes, slotTimeLabel } from "@/lib/manageAppointment";
import { canLookup, notFoundMessage, parseLookupResponse, type ApptSummary } from "@/lib/manageLookup";
import { slipDoctor } from "@/lib/practitioners/slipDoctor";
import { formatDoctorName } from "@/lib/seo/doctorSeo";
import type { ManagePrefill } from "./ManageDialogContext";

type Appt = {
  id: string; doctor_id: string; patient_name: string; patient_phone: string;
  service_name: string; appointment_type: string; date: string; time_slot: string | null;
  status: string; token_number: string; amount: number; reschedule_count: number;
  chief_complaint: string | null; meeting_link: string | null; created_at: string;
  payment_status?: string | null; payment_method?: string | null; payment_gateway?: string | null;
  gateway_payment_id?: string | null; gateway_order_id?: string | null; paid_at?: string | null;
  /** The doctor the visit is with (multi-doctor clinics); the primary in a single-doctor clinic. */
  practitioner_id?: string | null; practitioner_name?: string | null;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Filled in when the patient arrives from a booking link (token and/or phone). */
  prefill?: ManagePrefill | null;
};

const statusStyle = (s: string) => {
  switch (s) {
    case "confirmed": return "bg-success/10 text-success border-success/30";
    case "pending": return "bg-warning/10 text-warning border-warning/30";
    case "completed": return "bg-royal/10 text-royal border-royal/30";
    case "cancelled": return "bg-destructive/10 text-destructive border-destructive/30";
    default: return "";
  }
};

/**
 * "My appointment" as a dialog on the doctor's site. The patient enters their token number,
 * their mobile number, or both:
 *  - token (with or without the phone) -> the full appointment, live queue, slips;
 *  - phone only -> a short masked summary (the database never returns the token, complaint or
 *    payment details for a phone alone), with a nudge to add the token for the rest.
 */
const ManageAppointmentDialog = ({ open, onOpenChange, prefill }: Props) => {
  const { profile: doctor, settings, practitioners = [] } = useDoctorData();
  const slug = doctor?.slug as string | undefined;
  const [token, setToken] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [appt, setAppt] = useState<Appt | null>(null);
  const [list, setList] = useState<ApptSummary[] | null>(null);
  const [upcomingCheckup, setUpcomingCheckup] = useState<{ doctor_name: string; next_checkup_date: string; reminder_enabled: boolean } | null>(null);
  const [queueLive, setQueueLive] = useState(true);
  const [queueInfo, setQueueInfo] = useState<{
    found: boolean; queue_number?: number; state?: string; ahead?: number | null; now_serving?: number | null; avg_minutes?: number | null;
  } | null>(null);
  const [slipOpen, setSlipOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const clear = () => {
    setAppt(null); setList(null); setUpcomingCheckup(null); setQueueInfo(null);
    setSlipOpen(false); setReceiptOpen(false);
  };

  const lookup = async (e?: React.FormEvent, override?: ManagePrefill) => {
    e?.preventDefault();
    const t = override?.token ?? token;
    const p = override?.phone ?? phone;
    if (!doctor || !canLookup(t, p)) return;
    setLoading(true);
    const { data, error } = await (supabase as any).rpc("find_my_appointments", {
      _doctor_id: doctor.id, _token: normalizeBookingToken(t), _phone: p.trim(),
    });
    setLoading(false);
    if (error) {
      // A network or server failure is not "no such appointment".
      toast.error(
        error.message?.includes("TOO_MANY_ATTEMPTS")
          ? "Too many attempts. Please wait 15 minutes and try again, or call the clinic."
          : "Could not reach the server. Please check your connection and try again.",
      );
      return;
    }
    const res = parseLookupResponse(data);
    if (res.mode === "list") {
      clear();
      setList(res.appointments);
      return;
    }
    if (res.mode !== "full") {
      toast.error(
        res.mode === "needs_phone"
          ? "This is an older booking number. Please enter your mobile number as well."
          : notFoundMessage(t, p),
      );
      clear();
      return;
    }
    const row = res.appointment as unknown as Appt;
    setList(null);
    setAppt(row);
    const { data: checkupData } = await (supabase as any).rpc("get_upcoming_checkup", {
      _doctor_id: doctor.id, _phone: row.patient_phone, _token: row.token_number,
    });
    const checkupRow = Array.isArray(checkupData) ? checkupData[0] : checkupData;
    setUpcomingCheckup(checkupRow || null);
  };

  // Opening from a booking link (#token=...&phone=...): fill the form and search once.
  const prefillKey = prefill ? `${prefill.token ?? ""}|${prefill.phone ?? ""}` : "";
  const lastPrefill = useRef("");
  useEffect(() => {
    if (!open || !doctor || !prefillKey || lastPrefill.current === prefillKey) return;
    lastPrefill.current = prefillKey;
    setToken(prefill?.token ?? "");
    setPhone(prefill?.phone ?? "");
    lookup(undefined, prefill ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doctor?.id, prefillKey]);

  // Closing the dialog forgets the patient's details (shared phones, public computers).
  useEffect(() => {
    if (open) return;
    clear();
    setToken("");
    setPhone("");
    lastPrefill.current = "";
  }, [open]);

  // Live place in line. Visitors have no read access to appointments, so realtime never
  // reaches them; they poll one narrow function that returns numbers only.
  useEffect(() => {
    if (!open || !appt || !doctor || appt.appointment_type !== "clinic") return;
    // The line only exists on the day of the visit; a future booking has nothing to watch.
    if (appt.date !== clinicToday()) return;
    // A closed booking has no line to watch.
    if (["cancelled", "completed", "no_show"].includes(appt.status)) return;
    let cancelled = false;
    let inFlight = false;
    const refresh = async () => {
      // No point polling from a hidden tab or while the last request is still running.
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const [queueRes, freshRes] = await Promise.all([
          (supabase as any).rpc("get_my_queue_status", {
            _doctor_id: doctor.id, _token: appt.token_number, _phone: appt.patient_phone,
          }),
          // Also refresh the appointment itself to catch status/date changes.
          (supabase as any).rpc("get_appointment_by_token", {
            _doctor_id: doctor.id, _token: appt.token_number, _phone: appt.patient_phone,
          }),
        ]);
        if (cancelled) return;
        if (!queueRes.error && queueRes.data) setQueueInfo(queueRes.data);
        const row = Array.isArray(freshRes.data) ? freshRes.data[0] : freshRes.data;
        if (!freshRes.error && row) {
          // Compare against the latest state, not the one captured when the effect ran.
          setAppt((prev) => (prev && (prev.status !== row.status || prev.date !== row.date || prev.time_slot !== row.time_slot) ? row : prev));
        }
        setQueueLive(!queueRes.error && !freshRes.error);
      } finally {
        inFlight = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, 10000);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, appt?.id, appt?.status, doctor?.id]);

  // Multi-doctor clinics only: the slip and receipt name the visit's own doctor.
  const isMulti = practitioners.length >= 2;
  const apptPractitionerId = isMulti ? appt?.practitioner_id ?? null : null;
  const apptPractitioner = apptPractitionerId ? practitioners.find((p) => p.id === apptPractitionerId) ?? null : null;
  // (is_owner, not is_primary: a non-owner main doctor is still someone else); the owner's row (or no match) keeps the clinic profile as is.
  const slipProfile = useMemo(
    () => (apptPractitioner && !apptPractitioner.is_owner ? slipDoctor(doctor, { ...apptPractitioner, signature_url: null }) : doctor),
    [doctor, apptPractitioner],
  );

  const apptDate = appt ? parseISO(appt.date) : null;
  const timeLabel = slotTimeLabel(appt?.time_slot);
  const payment = appt ? paymentSummary(appt) : null;
  const hasReceipt = Boolean(appt?.payment_status === "paid" && appt.gateway_payment_id);
  const canShowSlip = Boolean(appt && appt.status !== "cancelled");
  const isClinicVisit = appt?.appointment_type === "clinic";
  const isToday = appt?.date === clinicToday();
  const isOpen = appt ? ["pending", "confirmed"].includes(appt.status) : false;
  const queueHref = slug ? `/dr/${slug}/queue` : null;

  const downloadSlip = () =>
    downloadPdfFromNode("[data-slip-print-root] .slip-card", pdfFileName("Appointment", appt?.patient_name, appt?.date, appt?.token_number));
  const downloadReceipt = () =>
    downloadPdfFromNode("[data-payment-slip-print-root] .slip-card", pdfFileName("Payment-Receipt", appt?.patient_name, appt?.date, appt?.token_number));
  // One tap: open the slip (it renders the document) and save it as a PDF once it has mounted.
  const quickDownload = (which: "slip" | "receipt") => {
    if (which === "slip") {
      setSlipOpen(true);
      setTimeout(downloadSlip, 350);
    } else {
      setReceiptOpen(true);
      setTimeout(downloadReceipt, 350);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto p-6 md:p-8">
          <DialogHeader className="space-y-2 text-left">
            <DialogTitle className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
              <CalendarCheck className="h-6 w-6 text-royal" /> {appt ? "Your Appointment" : "Find Your Appointment"}
            </DialogTitle>
            <DialogDescription>
              {appt
                ? <>With {isMulti && appt.practitioner_name ? formatDoctorName(appt.practitioner_name) : `Dr. ${doctor?.full_name ?? ""}`}{doctor?.clinic_name ? ` · ${doctor.clinic_name}` : ""}</>
                : "Enter your token number or your mobile number, either one is enough, to see your appointment, follow the live queue and download your slips."}
            </DialogDescription>
          </DialogHeader>

          {!appt && (
            <form onSubmit={lookup} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="manage-token">Token Number</Label>
                <Input id="manage-token" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="e.g. TK7M2QX9" className="h-10" />
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
                <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="manage-phone">Phone Number</Label>
                <Input id="manage-phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Registered mobile" className="h-10" />
              </div>
              <Button type="submit" className="w-full h-10 bg-royal hover:bg-royal/90" disabled={loading || !canLookup(token, phone)}>
                {loading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Looking up…</> : "Find My Appointment"}
              </Button>

              {list && (
                <section aria-labelledby="manage-list-heading" className="space-y-3 pt-1">
                  <h2 id="manage-list-heading" className="font-heading font-semibold text-sm text-foreground">
                    {list.length === 1 ? "1 appointment found" : `${list.length} appointments found`}
                  </h2>
                  <ul className="space-y-2">
                    {list.map((a, i) => (
                      <li key={i} className="rounded-xl border border-border p-3 text-sm space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium">{a.service_name}</span>
                          <Badge variant="outline" className={`capitalize ${statusStyle(a.status)}`}>{a.status}</Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {format(parseISO(a.date), "EEE, d MMM yyyy")}{slotTimeLabel(a.time_slot) ? ` · ${slotTimeLabel(a.time_slot)}` : " · Walk-in"}
                          {a.practitioner_name && isMulti ? ` · ${formatDoctorName(a.practitioner_name)}` : ""}
                        </div>
                        {a.patient_name && <div className="text-xs text-muted-foreground">Patient: {a.patient_name}</div>}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground rounded-lg bg-secondary px-3 py-2">
                    For your slips, live queue and payment details, enter the token number from your booking above and search again.
                  </p>
                </section>
              )}
            </form>
          )}

          {appt && (
            <div className="space-y-5">
              <div className="bg-secondary rounded-xl p-4 space-y-2 text-sm">
                <div className="flex justify-between items-center">
                  <span className="text-text-gray">Token</span>
                  <span className="font-heading font-bold text-primary">#{appt.token_number}</span>
                </div>
                <div className="flex justify-between"><span className="text-text-gray">Patient</span><span className="font-medium">{appt.patient_name}</span></div>
                {isMulti && appt.practitioner_name && (
                  <div className="flex justify-between"><span className="text-text-gray">Doctor</span><span className="font-medium">{formatDoctorName(appt.practitioner_name)}</span></div>
                )}
                <div className="flex justify-between"><span className="text-text-gray">Service</span><span className="font-medium">{appt.service_name}</span></div>
                <div className="flex justify-between"><span className="text-text-gray">Date</span><span className="font-medium">{format(parseISO(appt.date), "EEE, d MMM yyyy")}</span></div>
                <div className="flex justify-between"><span className="text-text-gray">Time</span><span className="font-medium">{timeLabel || "Walk-in"}</span></div>
                {payment && (
                  <div className="flex justify-between gap-3">
                    <span className="text-text-gray">Payment</span>
                    <span className={`font-medium text-right ${payment.tone === "good" ? "text-success" : payment.tone === "warn" ? "text-warning" : ""}`}>{payment.label}</span>
                  </div>
                )}
                <div className="flex justify-between items-center pt-1">
                  <span className="text-text-gray">Status</span>
                  <Badge variant="outline" className={`capitalize ${statusStyle(appt.status)}`}>{appt.status}</Badge>
                </div>
                {appt.reschedule_count > 0 && (
                  <div className="flex justify-between text-xs text-warning pt-1">
                    <span>Rescheduled</span><span>{appt.reschedule_count} time{appt.reschedule_count > 1 ? "s" : ""}</span>
                  </div>
                )}
              </div>

              {upcomingCheckup && (
                <div className="rounded-xl border border-royal/20 bg-royal/5 p-4 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-royal uppercase tracking-wide">
                    <BellRing className="h-3.5 w-3.5" /> Upcoming Checkup
                  </div>
                  <p className="text-sm text-foreground">
                    Dr. {upcomingCheckup.doctor_name} <br />
                    Regular Health Checkup <br />
                    <span className="font-heading font-bold text-primary">
                      {format(parseISO(upcomingCheckup.next_checkup_date), "d MMMM yyyy")}
                    </span>
                  </p>
                  {upcomingCheckup.reminder_enabled && (
                    <p className="text-[11px] text-success font-medium">Reminder enabled</p>
                  )}
                  {slug && (
                    <Link to={`/dr/${slug}#booking`} onClick={() => onOpenChange(false)}>
                      <Button size="sm" className="h-8 text-xs bg-royal hover:bg-royal/90">Book Appointment</Button>
                    </Link>
                  )}
                </div>
              )}

              {isClinicVisit && isOpen && (
                <section aria-labelledby="queue-heading" className="rounded-xl border border-royal/20 bg-royal/5 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-royal" aria-hidden="true" />
                    <h2 id="queue-heading" className="font-heading font-semibold text-sm text-royal">Live queue</h2>
                    {isToday && queueInfo?.found && (
                      <span className="ml-auto text-[11px] flex items-center gap-1 text-royal/80">
                        <span className={`h-1.5 w-1.5 rounded-full ${queueLive ? "bg-success animate-pulse" : "bg-warning"}`} aria-hidden="true" />
                        {queueLive ? "Live" : "Reconnecting…"}
                      </span>
                    )}
                  </div>

                  {!isToday ? (
                    <p className="text-sm text-foreground/80">
                      The queue opens on the day of your visit{apptDate ? ` (${format(apptDate, "EEE, d MMM")})` : ""}. Come back to this page then to see how many patients are ahead of you.
                    </p>
                  ) : queueInfo?.found ? (
                    <div role="status" aria-live="polite" className="space-y-3">
                      <p className="font-semibold text-sm text-royal">
                        {queueInfo.state === "serving" && "It's your turn — please go in."}
                        {queueInfo.state === "waiting" && (queueInfo.ahead === 0 ? "You're next in line!" : `${queueInfo.ahead} patient${queueInfo.ahead === 1 ? "" : "s"} ahead of you`)}
                        {queueInfo.state === "skipped" && "You were skipped — please check with the reception."}
                        {queueInfo.state === "done" && "Your visit is complete."}
                        {(queueInfo.state === "cancelled" || queueInfo.state === "no_show") && "This visit is closed."}
                      </p>
                      {(queueInfo.state === "waiting" || queueInfo.state === "serving") && (
                        <dl className="grid grid-cols-3 gap-2 text-center">
                          <div className="rounded-lg bg-background p-2">
                            <dt className="text-[11px] text-muted-foreground">Your number</dt>
                            <dd className="font-heading font-bold text-xl text-primary">#{queueInfo.queue_number}</dd>
                          </div>
                          <div className="rounded-lg bg-background p-2">
                            <dt className="text-[11px] text-muted-foreground">Now serving</dt>
                            <dd className="font-heading font-bold text-xl text-primary">{queueInfo.now_serving != null ? `#${queueInfo.now_serving}` : "—"}</dd>
                          </div>
                          <div className="rounded-lg bg-background p-2">
                            <dt className="text-[11px] text-muted-foreground">Est. wait</dt>
                            <dd className="font-heading font-bold text-xl text-primary">
                              {queueInfo.state === "serving" ? "Now" : (() => {
                                const mins = queueWaitMinutes(queueInfo);
                                return mins != null ? `~${mins} min` : "—";
                              })()}
                            </dd>
                          </div>
                        </dl>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-foreground/80">
                      Your queue number appears here once you check in at the reception. This page updates by itself.
                    </p>
                  )}

                  {isToday && queueHref && (
                    <Link to={queueHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-royal hover:underline">
                      <MonitorPlay className="h-4 w-4" aria-hidden="true" /> Open the clinic's queue screen
                    </Link>
                  )}
                </section>
              )}

              {canShowSlip && (
                <section aria-labelledby="docs-heading" className="space-y-2">
                  <h2 id="docs-heading" className="font-heading font-semibold text-sm text-foreground">Your documents</h2>
                  <div className="rounded-xl border border-border divide-y divide-border">
                    <div className="flex items-center gap-3 p-3">
                      <FileText className="h-5 w-5 text-royal shrink-0" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Booking slip</p>
                        <p className="text-xs text-muted-foreground">Token, date, time and clinic details</p>
                      </div>
                      <Button size="sm" variant="ghost" className="h-9" onClick={() => setSlipOpen(true)} aria-label="View booking slip">
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" className="h-9" onClick={() => quickDownload("slip")}>
                        <Download className="h-4 w-4 mr-1.5" /> PDF
                      </Button>
                    </div>
                    {hasReceipt && (
                      <div className="flex items-center gap-3 p-3">
                        <Receipt className="h-5 w-5 text-success shrink-0" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">Payment receipt</p>
                          <p className="text-xs text-muted-foreground">Online payment of ₹{appt.amount}</p>
                        </div>
                        <Button size="sm" variant="ghost" className="h-9" onClick={() => setReceiptOpen(true)} aria-label="View payment receipt">
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button size="sm" variant="outline" className="h-9" onClick={() => quickDownload("receipt")}>
                          <Download className="h-4 w-4 mr-1.5" /> PDF
                        </Button>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {appt.appointment_type === "online" && (appt.status === "pending" || appt.status === "confirmed") && (
                <VideoConsultationCard
                  appointmentId={appt.id}
                  date={appt.date}
                  timeSlot={appt.time_slot}
                  role="patient"
                  status={appt.status}
                  hasMeeting={!!appt.meeting_link}
                  patientToken={appt.token_number}
                  patientPhone={appt.patient_phone}
                />
              )}

              <button className="text-xs text-muted-foreground hover:underline" onClick={() => { clear(); setToken(""); setPhone(""); }}>
                Look up a different appointment
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {open && appt && doctor && (
        <AppointmentSlip
          open={slipOpen}
          onClose={() => setSlipOpen(false)}
          profile={slipProfile}
          settings={settings}
          token={appt.token_number}
          service={{ name: appt.service_name, price: Number(appt.amount) || 0 }}
          type={appt.appointment_type === "online" ? "online" : "clinic"}
          date={apptDate}
          time={timeLabel}
          patientName={appt.patient_name}
          patientPhone={appt.patient_phone}
          paymentStatus={appt.payment_status ?? undefined}
          forceConfirmed={appt.status === "confirmed" || appt.status === "completed"}
          onDownload={downloadSlip}
        />
      )}
      {open && appt && doctor && hasReceipt && (
        <PaymentSlip
          open={receiptOpen}
          onClose={() => setReceiptOpen(false)}
          profile={slipProfile}
          token={appt.token_number}
          service={{ name: appt.service_name, price: Number(appt.amount) || 0 }}
          type={appt.appointment_type === "online" ? "online" : "clinic"}
          date={apptDate}
          time={timeLabel}
          patientName={appt.patient_name}
          patientPhone={appt.patient_phone}
          amount={Number(appt.amount) || 0}
          razorpayPaymentId={appt.gateway_payment_id ?? ""}
          razorpayOrderId={appt.gateway_order_id ?? ""}
          paidAt={appt.paid_at ?? appt.created_at}
          onDownload={downloadReceipt}
        />
      )}
    </>
  );
};

export default ManageAppointmentDialog;
