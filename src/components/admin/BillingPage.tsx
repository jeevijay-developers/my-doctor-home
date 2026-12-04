import { csvCell } from "@/lib/csv";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import {
  CreditCard, TrendingUp, Calendar, IndianRupee, Download,
  FileText, Loader2, X,
} from "lucide-react";
import { format, startOfWeek, startOfMonth, endOfWeek, endOfMonth, addMonths, subMonths } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import type { InvoicePayload } from "@/lib/invoicePdf";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import LockedFeatureCard from "./LockedFeatureCard";
import { StatCardsSkeleton, TableRowsSkeleton } from "./skeletons/ListSkeletons";
import { PAGE_SIZE } from "@/components/shared/PaginationBar";
import BillingStatCards from "./billing/BillingStatCards";
import BillingModeSplit from "./billing/BillingModeSplit";
import BillingTransactions from "./billing/BillingTransactions";
import BillingInvoices from "./billing/BillingInvoices";
import { paymentMethodLabel } from "@/lib/paymentDetails";
import { usePractitioners } from "@/hooks/usePractitioners";
import DoctorRevenuePanel from "./DoctorRevenuePanel";
import PractitionerSelect, { ALL_DOCTORS } from "./PractitionerSelect";
import { UNATTRIBUTED, istMonthRange, stripDoctorTitle } from "@/lib/practitioners/revenue";
import {
  fetchAllBillingTransactions, fetchBillingInvoices, fetchBillingSummary, fetchBillingTransactions, fetchRawBilling,
} from "@/lib/billing/api";
import {
  buildFallbackModel, filterTransactions, summarizeFallback, type DoctorScope,
} from "@/lib/billing/fallback";
import {
  PAYMENT_MODES, type BillingSummary, type Invoice, type RawBilling, type SummaryParams, type TxRow,
} from "@/lib/billing/types";

const EMPTY_SUMMARY: BillingSummary = {
  total_gross: 0, total_net: 0, day_gross: 0, week_gross: 0, period_gross: 0, period_net: 0,
  modes: { cash: { count: 0, total: 0 }, upi: { count: 0, total: 0 }, card: { count: 0, total: 0 }, online: { count: 0, total: 0 }, unrecorded: { count: 0, total: 0 } },
  paid_total: 0, counts: { paid: 0, pending: 0, pay_at_clinic: 0, refunded: 0, total: 0 }, earliest_date: null, invoice_count: 0,
};

const BillingPage = () => {
  const { profile, can, role, myPractitionerId } = useProfile();
  const { isMulti, byId } = usePractitioners();
  // A doctor login (role "doctor") must never see other doctors' money: no earnings strip, no doctor
  // picker, and the whole page is narrowed to their own doctor. This is a screen convenience, the
  // database report (get_practitioner_revenue) is what enforces who may read clinic-wide figures.
  const ownDoctorOnly = isMulti && role === "doctor";
  const canSeeDoctorMoney = isMulti && !!can?.("billing.view") && role !== "doctor";
  const [doctorFilter, setDoctorFilter] = useState<string>(ALL_DOCTORS);
  const activeDoctor: string = !isMulti ? ALL_DOCTORS : ownDoctorOnly ? (myPractitionerId ?? "none") : doctorFilter;
  // Effective access (plan default + any active Superadmin override), not
  // raw plan tier — see FEATURE_KEYS.BILLING_INVOICES.
  const { hasFeature, loading: planLoading } = useFeatureAccess();
  const isPremium = hasFeature(FEATURE_KEYS.BILLING_INVOICES);
  const [raw, setRaw] = useState<RawBilling | null>(null);
  // "rpc": numbers and pages come from the billing RPCs. "fallback": every row is loaded and added up
  // in the browser (the RPCs are missing or answered oddly). null until the first load decides.
  const [mode, setMode] = useState<"rpc" | "fallback" | null>(null);
  const modeRef = useRef<"rpc" | "fallback" | null>(null);
  const [rpcSummary, setRpcSummary] = useState<BillingSummary | null>(null);
  const [txData, setTxData] = useState<{ total: number; rows: TxRow[] }>({ total: 0, rows: [] });
  const [invData, setInvData] = useState<{ total: number; rows: Invoice[] }>({ total: 0, rows: [] });
  const [reloadTick, setReloadTick] = useState(0);
  const [exporting, setExporting] = useState(false);
  const paramsRef = useRef<SummaryParams | null>(null);
  const paramsKeyRef = useRef("");
  const lastKeyRef = useRef("");
  const [filter, setFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState("all");
  // Transactions list defaults to the current month; switching to Date
  // narrows it to a single day instead. Mirrors the period-filter UX in
  // AppointmentsPage (DateFilter + PaginationBar).
  const [periodMode, setPeriodMode] = useState<"month" | "date">("month");
  const [periodActive, setPeriodActive] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [invoicePage, setInvoicePage] = useState(1);
  const [viewingInvoice, setViewingInvoice] = useState<Invoice | null>(null);
  const [dataStatus, setDataStatus] = useState<"loading" | "error" | "ready">("loading");

  const switchToFallback = () => { modeRef.current = "fallback"; setMode("fallback"); };

  const loadData = async () => {
    if (!profile) return;
    setDataStatus((s) => (s === "ready" ? s : "loading"));
    try {
      // Preferred path: one small summary from the database. Any failure drops to the old full load.
      if (modeRef.current !== "fallback" && paramsRef.current) {
        const key = paramsKeyRef.current;
        const s = await fetchBillingSummary(paramsRef.current);
        if (s) {
          lastKeyRef.current = key;
          setRpcSummary(s);
          modeRef.current = "rpc";
          setMode("rpc");
          setReloadTick((t) => t + 1);
          setDataStatus("ready");
          return;
        }
      }
      // Fallback: read every row (pages of 1,000) and add up in the browser. A failed table makes the
      // whole load fail (never shown as empty).
      const data = await fetchRawBilling(profile.id);
      setRaw(data);
      switchToFallback();
      setDataStatus("ready");
    } catch (e) {
      console.error("Billing load failed", e);
      setDataStatus("error");
    }
  };

  useEffect(() => {
    if (profile && isPremium) {
      loadData();
    }
  }, [profile, isPremium]);

  // Realtime: refresh when appointments, invoices, ledger, or payments change for this doctor
  // A burst of row events (one payment touches several tables) is ONE reload.
  const reloadDebounced = useDebouncedCallback(() => { loadData(); }, 1000);
  useEffect(() => {
    if (!profile || !isPremium) return;
    const channel = supabase.channel(`billing-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments", filter: `doctor_id=eq.${profile.id}` }, reloadDebounced)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices", filter: `doctor_id=eq.${profile.id}` }, reloadDebounced)
      .on("postgres_changes", { event: "*", schema: "public", table: "doctor_ledger", filter: `doctor_id=eq.${profile.id}` }, reloadDebounced)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments", filter: `doctor_id=eq.${profile.id}` }, reloadDebounced)
      .subscribe();
    return () => { reloadDebounced.cancel(); supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, isPremium]);

  // Invoices are created by the database (invoice_on_appointment_billable: only when the visit is
  // completed AND paid). The client never inserts them, so a paid-but-not-completed appointment
  // cannot get an invoice from here.
  // Reset to page 1 whenever the filtered result set changes shape underneath the pager.
  useEffect(() => { setPage(1); }, [filter, modeFilter, periodMode, periodActive, selectedMonth, selectedDate, activeDoctor]);
  useEffect(() => { setInvoicePage(1); }, [activeDoctor]);

  const today = format(new Date(), "yyyy-MM-dd");
  const selectedMonthStart = format(startOfMonth(selectedMonth), "yyyy-MM-dd");
  const selectedMonthEnd = format(endOfMonth(selectedMonth), "yyyy-MM-dd");
  const selectedDateStr = format(selectedDate, "yyyy-MM-dd");
  const isCurrentMonthSelected = format(selectedMonth, "yyyy-MM") === format(new Date(), "yyyy-MM");
  const isTodaySelected = selectedDateStr === today;

  // The three revenue cards track whatever period is active in the
  // Transactions filter below: picking a Date pivots Day/Week/Month around
  // that date, picking a Month pivots the Month card to it, and clearing the
  // filter falls back to the real today/this-week/this-month.
  const dateModeActive = periodActive && periodMode === "date";
  const monthModeActive = periodActive && periodMode === "month";

  const weekRefDate = dateModeActive ? selectedDate : new Date();
  const weekStart = format(startOfWeek(weekRefDate), "yyyy-MM-dd");
  const weekEnd = format(endOfWeek(weekRefDate), "yyyy-MM-dd");

  const dayCardDate = dateModeActive ? selectedDateStr : today;
  const dayCardLabel = dateModeActive && !isTodaySelected ? format(selectedDate, "d MMM yyyy") : "Today's Revenue";
  const weekCardLabel = dateModeActive && !isTodaySelected ? `Week of ${format(startOfWeek(selectedDate), "d MMM")}` : "This Week";
  const monthCardStart = monthModeActive ? selectedMonthStart : dateModeActive ? format(startOfMonth(selectedDate), "yyyy-MM-dd") : format(startOfMonth(new Date()), "yyyy-MM-dd");
  const monthCardEnd = monthModeActive ? selectedMonthEnd : dateModeActive ? format(endOfMonth(selectedDate), "yyyy-MM-dd") : format(endOfMonth(new Date()), "yyyy-MM-dd");
  // Clearing the transactions filter ("Showing all transactions") drops the
  // Month card's period bound entirely — it becomes a true all-time total
  // rather than silently reverting to the real current month.
  const monthCardLabel = !periodActive
    ? "All Time"
    : monthModeActive && !isCurrentMonthSelected
    ? format(selectedMonth, "MMMM yyyy")
    : dateModeActive && !isTodaySelected
    ? format(selectedDate, "MMMM yyyy")
    : "This Month";

  // "By doctor" report period (multi-doctor clinics): follows the same period filter as the
  // transactions list; with the filter cleared it falls back to the current month.
  // The fallback month is the IST month (the report's calendar), not the browser's local month.
  const istNowRange = istMonthRange(new Date());
  const perDoctorFrom = dateModeActive ? selectedDateStr : monthModeActive ? selectedMonthStart : istNowRange.from;
  const perDoctorTo = dateModeActive ? selectedDateStr : monthModeActive ? selectedMonthEnd : istNowRange.to;
  const perDoctorLabel = dateModeActive ? format(selectedDate, "d MMM yyyy") : monthModeActive ? format(selectedMonth, "MMMM yyyy") : `${format(new Date(`${istNowRange.from}T12:00:00`), "MMMM yyyy")} (page below shows all time)`;


  // What the database is asked for (also the key that tells us when to ask again).
  const sp = useMemo<SummaryParams>(() => ({
    from: periodActive ? (periodMode === "month" ? selectedMonthStart : selectedDateStr) : null,
    to: periodActive ? (periodMode === "month" ? selectedMonthEnd : selectedDateStr) : null,
    // The Month card's period; with the filter cleared it is all time.
    cardFrom: periodActive ? monthCardStart : null,
    cardTo: periodActive ? monthCardEnd : null,
    day: dayCardDate,
    weekFrom: weekStart,
    weekTo: weekEnd,
    practitionerId: activeDoctor === ALL_DOCTORS || activeDoctor === UNATTRIBUTED ? null : activeDoctor,
    unattributed: activeDoctor === UNATTRIBUTED,
  }), [periodActive, periodMode, selectedMonthStart, selectedMonthEnd, selectedDateStr, monthCardStart, monthCardEnd, dayCardDate, weekStart, weekEnd, activeDoctor]);
  const spKey = JSON.stringify(sp);
  paramsRef.current = sp;
  paramsKeyRef.current = spKey;

  // RPC mode: re-read the summary when the period or doctor changes (silently, no skeleton).
  useEffect(() => {
    if (mode !== "rpc" || !profile || !isPremium || spKey === lastKeyRef.current) return;
    let cancelled = false;
    (async () => {
      const s = await fetchBillingSummary(sp);
      if (cancelled) return;
      if (s) { lastKeyRef.current = spKey; setRpcSummary(s); } else { switchToFallback(); loadData(); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, spKey, profile, isPremium]);

  // RPC mode: the visible page of the Transactions list.
  useEffect(() => {
    if (mode !== "rpc" || !profile || !isPremium) return;
    let cancelled = false;
    (async () => {
      const r = await fetchBillingTransactions({
        from: sp.from, to: sp.to, practitionerId: sp.practitionerId, unattributed: sp.unattributed,
        status: filter, mode: modeFilter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
      });
      if (cancelled) return;
      if (r) setTxData(r); else { switchToFallback(); loadData(); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, profile, isPremium, page, filter, modeFilter, sp.from, sp.to, sp.practitionerId, sp.unattributed, reloadTick]);

  // RPC mode: the visible page of the Invoices tab.
  useEffect(() => {
    if (mode !== "rpc" || !profile || !isPremium) return;
    let cancelled = false;
    (async () => {
      const r = await fetchBillingInvoices(sp.practitionerId, sp.unattributed, PAGE_SIZE, (invoicePage - 1) * PAGE_SIZE);
      if (cancelled) return;
      if (r) setInvData(r); else { switchToFallback(); loadData(); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, profile, isPremium, invoicePage, sp.practitionerId, sp.unattributed, reloadTick]);

  // ---- Fallback path: everything is added up here, memoised (only used when the RPCs are unavailable).
  const scope = useMemo<DoctorScope>(() => ({
    all: activeDoctor === ALL_DOCTORS,
    unattributed: activeDoctor === UNATTRIBUTED,
    practitionerId: activeDoctor === ALL_DOCTORS || activeDoctor === UNATTRIBUTED ? null : activeDoctor,
  }), [activeDoctor]);
  const fb = useMemo(() => (mode === "fallback" && raw ? buildFallbackModel(raw, scope) : null), [mode, raw, scope]);
  const fbSummary = useMemo(() => (fb ? summarizeFallback(fb, sp) : null), [fb, sp]);
  const fbFiltered = useMemo(
    () => (fb ? filterTransactions(fb.transactions, { from: sp.from, to: sp.to, status: filter, mode: modeFilter }) : []),
    [fb, sp.from, sp.to, filter, modeFilter],
  );

  const summary: BillingSummary = (mode === "rpc" ? rpcSummary : fbSummary) ?? EMPTY_SUMMARY;

  const doctorName = useCallback((pid: string | null | undefined): string | null =>
    isMulti && pid ? (byId?.(pid)?.display_name ?? null) : null, [isMulti, byId]);

  // Revenue totals come from the persisted invoices (not live appointments), so deleting an appointment
  // or patient later does NOT retroactively reduce Revenue / Billing figures. Refunded invoices are
  // excluded so refunded bookings do not inflate positive revenue.
  const todayRev = summary.day_gross;
  const weekRev = summary.week_gross;
  const monthRev = summary.period_gross;
  const totalGrossRev = summary.total_gross;
  const totalNetCredited = summary.total_net;
  const periodNetRev = summary.period_net;

  // The Month navigator can't go past the real current month, and can't go
  // earlier than the doctor's very first transaction.
  const currentMonthKey = format(new Date(), "yyyy-MM");
  const selectedMonthKey = format(selectedMonth, "yyyy-MM");
  const earliestTxDate = summary.earliest_date && summary.earliest_date < today ? summary.earliest_date : today;
  const earliestMonthKey = earliestTxDate.slice(0, 7);
  const canGoPrevMonth = selectedMonthKey > earliestMonthKey;
  const canGoNextMonth = selectedMonthKey < currentMonthKey;
  const monthYearOptions = useMemo(() => {
    const startYear = Number(earliestMonthKey.slice(0, 4));
    const endYear = Number(currentMonthKey.slice(0, 4));
    const years: number[] = [];
    for (let y = endYear; y >= startYear; y--) years.push(y);
    return years;
  }, [earliestMonthKey, currentMonthKey]);
  const jumpToYear = useCallback((year: number) => {
    setSelectedMonth((d) => {
      const next = new Date(year, d.getMonth(), 1);
      const nextKey = format(next, "yyyy-MM");
      if (nextKey > currentMonthKey) return startOfMonth(new Date());
      if (nextKey < earliestMonthKey) return new Date(Number(earliestMonthKey.slice(0, 4)), Number(earliestMonthKey.slice(5, 7)) - 1, 1);
      return next;
    });
  }, [currentMonthKey, earliestMonthKey]);
  const goPrevMonth = useCallback(() => setSelectedMonth((d) => subMonths(d, 1)), []);
  const goNextMonth = useCallback(() => setSelectedMonth((d) => addMonths(d, 1)), []);
  const clearPeriod = useCallback(() => setPeriodActive(false), []);
  const showThisMonth = useCallback(() => { setSelectedMonth(new Date()); setPeriodActive(true); }, []);
  const pickDate = useCallback((date: Date) => { setSelectedDate(date); setPeriodActive(true); setCalendarOpen(false); }, []);

  // How the money actually arrived, for the period on screen: paid transactions only, so
  // pending, pay-at-clinic and refunded rows never inflate cash / UPI / card totals.
  const modeTotals = useMemo(
    () => PAYMENT_MODES.map((m) => ({ mode: m, label: paymentMethodLabel(m), count: summary.modes[m].count, total: summary.modes[m].total })),
    [summary],
  );
  const unrecordedCount = summary.modes.unrecorded.count;
  const unrecordedTotal = summary.modes.unrecorded.total;
  const paidInPeriodTotal = summary.paid_total;

  const totalCount = mode === "rpc" ? txData.total : fbFiltered.length;
  const paginated: TxRow[] = mode === "rpc" ? txData.rows : fbFiltered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const invoiceTotal = mode === "rpc" ? invData.total : (fb?.invoices.length ?? 0);
  const invoicePageRows: Invoice[] = mode === "rpc"
    ? invData.rows
    : (fb?.invoices ?? []).slice((invoicePage - 1) * PAGE_SIZE, invoicePage * PAGE_SIZE);
  // If a refresh leaves fewer rows than the current page needs, step back to the last real page.
  useEffect(() => {
    const last = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    if (page > last) setPage(last);
  }, [totalCount, page]);
  useEffect(() => {
    const last = Math.max(1, Math.ceil(invoiceTotal / PAGE_SIZE));
    if (invoicePage > last) setInvoicePage(last);
  }, [invoiceTotal, invoicePage]);

  const paidCount = summary.counts.paid;
  const pendingCount = summary.counts.pending;
  const clinicCount = summary.counts.pay_at_clinic;
  const refundedCount = summary.counts.refunded;
  const allTxCount = summary.counts.total;
  const donutTotal = allTxCount || 1;

  const revenueCards = useMemo(() => [
    { label: dayCardLabel, value: todayRev, icon: Calendar },
    { label: weekCardLabel, value: weekRev, icon: TrendingUp },
    { label: monthCardLabel, value: monthRev, icon: IndianRupee },
  ], [dayCardLabel, todayRev, weekCardLabel, weekRev, monthCardLabel, monthRev]);

  const exportTransactionsCSV = useCallback(async () => {
    if (exporting) return;
    // RPC mode reads the matching rows page by page (the screen only holds one page); the fallback
    // already has them all in memory.
    let list: TxRow[] | null = fbFiltered;
    if (mode === "rpc") {
      setExporting(true);
      try {
        list = await fetchAllBillingTransactions({
          from: sp.from, to: sp.to, practitionerId: sp.practitionerId, unattributed: sp.unattributed,
          status: filter, mode: modeFilter,
        });
      } finally {
        setExporting(false);
      }
      if (!list) { toast.error("Could not export transactions"); return; }
    }
    const rows = list.map(a => ({
      ...(isMulti ? { "Doctor": doctorName(a.practitioner_id) ?? "Unattributed" } : {}),
      "Patient Name": a.patient_name,
      "Service": a.service_name,
      "Date": a.date,
      "Gross Amount (INR)": a.amount,
      "Net Credited (INR)": a.net_amount,
      "Settlement Status": a.settlement_label,
      "Payment Status": a.payment_status,
      "Payment Mode": a.payment_mode ? paymentMethodLabel(a.payment_mode) : "",
      "Payment Reference (UTR)": a.payment_reference ?? "",
      "Appointment Status": a.status,
      "Mock": a.is_mock ? "yes" : "no",
    }));
    if (rows.length === 0) { toast.error("No transactions to export"); return; }
    const headers = Object.keys(rows[0]);
    // A 12-digit UTR would open in Excel as 1.23457E+11, so that column is forced to text.
    const asText = (v: unknown) => (v === "" || v == null ? "" : `="${String(v).replace(/"/g, '""')}"`);
    const csv = [
      headers.join(","),
      ...rows.map(r => headers.map(h => (h === "Payment Reference (UTR)" ? asText((r as any)[h]) : csvCell((r as any)[h]))).join(",")),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeName = (profile?.full_name || "doctor").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
    a.download = `doctylia-transactions-${safeName}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Transactions exported");
  }, [exporting, mode, fbFiltered, sp, filter, modeFilter, isMulti, doctorName, profile]);
  const buildInvoicePayload = (inv: Invoice): InvoicePayload => ({
    invoice_number: inv.invoice_number,
    created_at: inv.created_at,
    patient_name: inv.patient_name,
    service_name: inv.service_name,
    amount: Number(inv.amount),
    gst_rate: Number(inv.gst_rate),
    gst_amount: Number(inv.gst_amount),
    total_amount: Number(inv.total_amount),
    clinic_gstin: inv.clinic_gstin,
    // A multi-doctor clinic's invoice names the doctor who saw the patient (the PDF adds "Dr. ").
    doctor_name: (isMulti && inv.practitioner_id ? stripDoctorTitle(byId?.(inv.practitioner_id)?.display_name) : "") || profile?.full_name || "Doctor",
    clinic_name: profile?.clinic_name,
    clinic_address: profile?.address,
    clinic_phone: profile?.phone,
    gst_registered: Boolean((profile as any)?.gst_registered),
  });

  const downloadInvoice = useCallback(async (inv: Invoice) => {
    const { generateInvoicePDF } = await import("@/lib/invoicePdf");
    generateInvoicePDF(buildInvoicePayload(inv));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMulti, byId, profile]);

  if (planLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }

  if (!isPremium) {
    return (
      <div className="max-w-6xl mx-auto">
        <LockedFeatureCard
          featureName="Billing & Invoices"
          description="Track revenue, auto-generate GST invoices, and export transactions. Available on Pro and Premium."
        />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
          <CreditCard className="h-6 w-6 text-success" /> Revenue
        </h1>
        {canSeeDoctorMoney && (
          <PractitionerSelect
            allowAll aria-label="Filter revenue by doctor" className="w-56"
            value={activeDoctor === UNATTRIBUTED ? null : activeDoctor}
            includeIds={activeDoctor !== ALL_DOCTORS && activeDoctor !== UNATTRIBUTED ? [activeDoctor] : undefined}
            placeholder="Unattributed" onChange={setDoctorFilter}
          />
        )}
      </div>

      {canSeeDoctorMoney && (
        <DoctorRevenuePanel
          from={perDoctorFrom}
          to={perDoctorTo}
          periodLabel={perDoctorLabel}
          selectedId={activeDoctor === ALL_DOCTORS ? null : activeDoctor}
          onSelect={(id) => setDoctorFilter(id ?? ALL_DOCTORS)}
        />
      )}

      {isMulti && activeDoctor !== ALL_DOCTORS && (
        <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg border border-royal/30 bg-royal/5 px-3 py-2 text-sm" data-testid="doctor-filter-banner">
          <span>
            Showing <strong>{activeDoctor === UNATTRIBUTED ? "unattributed entries" : (byId?.(activeDoctor)?.display_name ?? "this doctor")}</strong> only.
            {" "}These are two different views, so their numbers can differ.
            {" "}<strong>Earnings table above</strong> ({perDoctorLabel}): each visit counts when it was invoiced, a later refund is shown in the month it was made.
            {" "}<strong>Cards, charts, transactions and invoices below</strong>: this doctor only, refunded invoices left out, each card for the period in its label (the Gross Revenue and Net Credited totals are all time).
          </span>
          {!ownDoctorOnly && (
            <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-royal" onClick={() => setDoctorFilter(ALL_DOCTORS)}>
              <X className="h-3 w-3" /> All doctors
            </Button>
          )}
        </div>
      )}

      {dataStatus === "error" ? (
        <div role="alert" className="flex items-center justify-between gap-3 flex-wrap rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
          <span className="text-destructive">Could not load your revenue data. Totals are hidden until it loads.</span>
          <Button variant="outline" size="sm" onClick={() => loadData()}>Retry</Button>
        </div>
      ) : dataStatus === "loading" ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading revenue">
          <StatCardsSkeleton count={3} />
          <Card className="border-border/60 shadow-none"><CardContent className="p-4"><TableRowsSkeleton rows={6} /></CardContent></Card>
        </div>
      ) : (
      <>
      <BillingStatCards
        revenueCards={revenueCards}
        totalGrossRev={totalGrossRev}
        totalNetCredited={totalNetCredited}
        periodNetRev={periodNetRev}
        monthCardLabel={monthCardLabel}
      />

      <Tabs defaultValue="transactions" className="space-y-5">
        <TabsList className="bg-card border border-border h-11">
          <TabsTrigger value="transactions" className="gap-1.5"><CreditCard className="h-3.5 w-3.5" /> Transactions</TabsTrigger>
          <TabsTrigger value="invoices" className="gap-1.5">
            <FileText className="h-3.5 w-3.5" /> Invoices
          </TabsTrigger>
        </TabsList>

        <TabsContent value="transactions" className="space-y-4">
          <div className="grid lg:grid-cols-3 gap-6">
            <BillingTransactions
              filter={filter}
              onFilterChange={setFilter}
              modeFilter={modeFilter}
              onModeFilterChange={setModeFilter}
              exporting={exporting}
              onExport={exportTransactionsCSV}
              periodMode={periodMode}
              setPeriodMode={setPeriodMode}
              periodActive={periodActive}
              selectedMonth={selectedMonth}
              selectedDate={selectedDate}
              calendarOpen={calendarOpen}
              setCalendarOpen={setCalendarOpen}
              monthYearOptions={monthYearOptions}
              canGoPrevMonth={canGoPrevMonth}
              canGoNextMonth={canGoNextMonth}
              onJumpToYear={jumpToYear}
              onPrevMonth={goPrevMonth}
              onNextMonth={goNextMonth}
              onClearPeriod={clearPeriod}
              onThisMonth={showThisMonth}
              onDateChange={pickDate}
              totalCount={totalCount}
              allTxCount={allTxCount}
              doctorScoped={activeDoctor !== ALL_DOCTORS}
              rows={paginated}
              page={page}
              onPageChange={setPage}
              isMulti={isMulti}
              doctorName={doctorName}
            />

            <BillingModeSplit
              donutTotal={donutTotal}
              paidCount={paidCount}
              pendingCount={pendingCount}
              clinicCount={clinicCount}
              refundedCount={refundedCount}
              modeTotals={modeTotals}
              unrecordedCount={unrecordedCount}
              unrecordedTotal={unrecordedTotal}
              paidInPeriodTotal={paidInPeriodTotal}
            />
          </div>
        </TabsContent>

        <TabsContent value="invoices" className="space-y-3">
          <BillingInvoices
            invoiceTotal={invoiceTotal}
            invoicePageRows={invoicePageRows}
            doctorScoped={activeDoctor !== ALL_DOCTORS}
            invoicePage={invoicePage}
            onPageChange={setInvoicePage}
            doctorName={doctorName}
            onView={setViewingInvoice}
            onDownload={downloadInvoice}
          />
        </TabsContent>
      </Tabs>
      </>
      )}

      <Dialog open={!!viewingInvoice} onOpenChange={(o) => !o && setViewingInvoice(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-royal" /> Invoice Preview
            </DialogTitle>
          </DialogHeader>
          {viewingInvoice && (
            <div className="space-y-4 text-sm">
              <div className="flex items-start justify-between border-b border-border pb-3">
                <div>
                  <div className="font-heading font-bold text-lg text-primary">
                    Dr. {(isMulti && viewingInvoice.practitioner_id ? stripDoctorTitle(byId?.(viewingInvoice.practitioner_id)?.display_name) : "") || profile?.full_name}
                  </div>
                  {profile?.clinic_name && <div className="text-muted-foreground">{profile.clinic_name}</div>}
                  {profile?.address && <div className="text-xs text-muted-foreground max-w-[240px]">{profile.address}</div>}
                  {profile?.phone && <div className="text-xs text-muted-foreground">Phone: {profile.phone}</div>}
                  {(profile as any)?.gst_registered && (profile as any)?.gstin && (
                    <div className="text-xs text-muted-foreground">GSTIN: {(profile as any).gstin}</div>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-xs text-muted-foreground">Invoice #</div>
                  <div className="font-mono font-semibold text-foreground">{viewingInvoice.invoice_number}</div>
                  <div className="text-xs text-muted-foreground mt-2">Date</div>
                  <div className="text-foreground">{format(new Date(viewingInvoice.created_at), "d MMM yyyy")}</div>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Bill To</div>
                <div className="font-medium text-foreground">{viewingInvoice.patient_name}</div>
              </div>
              <div className="rounded-lg border border-border overflow-hidden">
                <div className="flex justify-between bg-royal text-white px-3 py-2 text-xs font-semibold">
                  <span>Description</span><span>Amount</span>
                </div>
                <div className="flex justify-between px-3 py-2 border-b border-border">
                  <span>{viewingInvoice.service_name}</span>
                  <span>₹{Number(viewingInvoice.amount).toFixed(2)}</span>
                </div>
                {(profile as any)?.gst_registered && Number(viewingInvoice.gst_rate) > 0 ? (
                  <div className="flex justify-between px-3 py-2 border-b border-border text-muted-foreground">
                    <span>GST @ {Number(viewingInvoice.gst_rate)}%</span>
                    <span>₹{Number(viewingInvoice.gst_amount).toFixed(2)}</span>
                  </div>
                ) : (
                  <div className="px-3 py-2 border-b border-border text-xs text-muted-foreground">GST Not Applicable</div>
                )}
                <div className="flex justify-between px-3 py-2 font-heading font-bold text-primary">
                  <span>Total</span>
                  <span>₹{Number(viewingInvoice.total_amount).toFixed(2)}</span>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setViewingInvoice(null)}>Close</Button>
                <Button className="bg-royal hover:bg-royal/90" onClick={() => downloadInvoice(viewingInvoice)}>
                  <Download className="h-4 w-4 mr-1" /> Download PDF
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default BillingPage;
