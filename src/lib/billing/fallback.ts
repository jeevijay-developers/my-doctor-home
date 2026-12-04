/* eslint-disable @typescript-eslint/no-explicit-any -- untyped door to RPCs and legacy rows */
// Client-side billing model: the original BillingPage maths, kept as the fallback for when the
// billing RPCs (migration 20261206130000) are not available. Pure functions, easy to memoise.
import { istDay } from "@/lib/practitioners/revenue";
import {
  PAYMENT_MODES,
  type BillingSummary, type Invoice, type LedgerRow, type PaymentRow, type RawBilling,
  type SettlementStatus, type SummaryParams, type TxRow,
} from "./types";

export type DoctorScope = { all: boolean; unattributed: boolean; practitionerId: string | null };

type Lookups = {
  apptById: Map<string, any>;
  ledgerByApptId: Map<string, LedgerRow>;
  paymentByApptId: Map<string, PaymentRow>;
};

const resolveSplit = (
  lk: Lookups,
  params: { grossAmount: number; appointmentId?: string | null; inv?: Invoice; paymentStatus?: string },
) => {
  const gross = Number(params.grossAmount || 0);
  const apptRow = params.appointmentId ? lk.apptById.get(params.appointmentId) : undefined;
  const ledgerRow = params.appointmentId ? lk.ledgerByApptId.get(params.appointmentId) : undefined;
  const paymentRow = params.appointmentId ? lk.paymentByApptId.get(params.appointmentId) : undefined;
  const inv = params.inv;

  const isPayAtClinic = params.paymentStatus === "pay_at_clinic" || apptRow?.payment_status === "pay_at_clinic";
  const isRefunded =
    params.paymentStatus === "refunded" ||
    inv?.status === "refunded" ||
    Boolean(ledgerRow?.refunded) ||
    paymentRow?.status === "refunded" ||
    paymentRow?.transfer_status === "reversed" ||
    apptRow?.payment_status === "refunded";

  if (isPayAtClinic) {
    return {
      gross, commission_percent: 0, commission_amount: 0, net_amount: gross, isRefunded: false,
      settlement_status: "pay_at_clinic" as SettlementStatus, settlement_label: "Pay at Clinic",
    };
  }

  const invPct = inv?.commission_percent != null ? Number(inv.commission_percent) : null;
  const ledgerPct = ledgerRow?.commission_percent != null ? Number(ledgerRow.commission_percent) : null;
  const paymentPct = paymentRow?.commission_percent != null ? Number(paymentRow.commission_percent) : null;

  const commission_percent =
    (invPct != null && invPct > 0 ? invPct : null) ??
    (ledgerPct != null && ledgerPct > 0 ? ledgerPct : null) ??
    (paymentPct != null && paymentPct > 0 ? paymentPct : null) ??
    invPct ?? ledgerPct ?? paymentPct ?? 0;

  const invComm = inv?.commission_amount != null ? Number(inv.commission_amount) : null;
  const ledgerComm = ledgerRow?.commission_amount != null ? Number(ledgerRow.commission_amount) : null;
  const paymentComm = paymentRow?.commission_amount != null ? Number(paymentRow.commission_amount) : null;

  const commission_amount =
    (invComm != null && invComm > 0 ? invComm : null) ??
    (ledgerComm != null && ledgerComm > 0 ? ledgerComm : null) ??
    (paymentComm != null && paymentComm > 0 ? paymentComm : null) ??
    (commission_percent > 0 ? +(Math.round(gross * commission_percent) / 100).toFixed(2) : 0);

  const invNet = inv?.net_amount != null ? Number(inv.net_amount) : null;
  const ledgerNet = ledgerRow?.doctor_share != null ? Number(ledgerRow.doctor_share) : null;
  const paymentNet = paymentRow?.doctor_share != null ? Number(paymentRow.doctor_share) : null;

  const net_amount =
    commission_amount > 0
      ? (invNet != null && invNet < gross ? invNet : null) ??
        (ledgerNet != null && ledgerNet < gross ? ledgerNet : null) ??
        (paymentNet != null && paymentNet < gross ? paymentNet : null) ??
        +(gross - commission_amount).toFixed(2)
      : invNet ?? ledgerNet ?? paymentNet ?? gross;

  let settlement_status: SettlementStatus = "settled";
  let settlement_label = "Settled";
  if (isRefunded) {
    settlement_status = "refunded"; settlement_label = "Refunded";
  } else if (paymentRow?.transfer_status === "failed") {
    settlement_status = "failed"; settlement_label = "Settlement failed";
  } else if (paymentRow?.transfer_status === "processed" || ledgerRow?.paid === true) {
    settlement_status = "settled"; settlement_label = "Settled";
  } else if (paymentRow || ledgerRow) {
    settlement_status = "pending_settlement"; settlement_label = "Pending settlement";
  }
  return { gross, commission_percent, commission_amount, net_amount, isRefunded, settlement_status, settlement_label };
};

export type FallbackModel = {
  /** Invoices of the selected doctor, newest first (the Invoices tab). */
  invoices: Invoice[];
  /** Every transaction of the selected doctor, newest day first. */
  transactions: TxRow[];
};

export function buildFallbackModel(raw: RawBilling, scope: DoctorScope): FallbackModel {
  const lk: Lookups = {
    // Lookups use EVERY appointment: an invoice keeps its own doctor even if the visit was moved later.
    apptById: new Map(raw.appointments.map((a) => [a.id, a])),
    ledgerByApptId: new Map(raw.ledger.filter((l) => l.appointment_id).map((l) => [l.appointment_id, l])),
    paymentByApptId: new Map(raw.payments.filter((p) => p.appointment_id).map((p) => [p.appointment_id, p])),
  };
  const gatewayOf = (id: string | null | undefined) => (id ? lk.apptById.get(id)?.payment_gateway : undefined);
  const inScope = (pid: string | null | undefined) =>
    scope.all ? true : scope.unattributed ? !pid : pid === scope.practitionerId;

  const invoices = raw.invoices.filter((i) => inScope(i.practitioner_id));
  const appointments = raw.appointments.filter((a) => inScope(a.practitioner_id));
  // From ALL invoices, so another doctor's invoice never makes its appointment reappear as an open row.
  const invoicedApptIds = new Set(raw.invoices.map((i) => i.appointment_id).filter(Boolean));

  const invoiceTx: TxRow[] = invoices.map((i) => {
    const split = resolveSplit(lk, { grossAmount: Number(i.amount || 0), appointmentId: i.appointment_id, inv: i });
    return {
      key: `inv-${i.id}`,
      payment_mode: i.payment_method ?? (gatewayOf(i.appointment_id) ? "online" : null),
      payment_reference: i.payment_reference ?? null,
      practitioner_id: i.practitioner_id ?? null,
      patient_name: i.patient_name,
      service_name: i.service_name,
      date: istDay(i.created_at || ""),
      amount: split.gross,
      commission_percent: split.commission_percent,
      commission_amount: split.commission_amount,
      net_amount: split.net_amount,
      settlement_status: split.settlement_status,
      settlement_label: split.settlement_label,
      payment_status: split.isRefunded ? "refunded" : "paid",
      status: split.isRefunded ? "cancelled" : "completed",
      is_mock: gatewayOf(i.appointment_id) === "razorpay_mock",
    };
  });

  const openApptTx: TxRow[] = appointments
    .filter((a) => !invoicedApptIds.has(a.id))
    .map((a) => {
      const split = resolveSplit(lk, { grossAmount: Number(a.amount || 0), appointmentId: a.id, paymentStatus: a.payment_status });
      const paymentStatus: TxRow["payment_status"] = split.isRefunded ? "refunded" : (a.payment_status || "pending");
      const money = paymentStatus === "paid" || paymentStatus === "refunded";
      return {
        key: `apt-${a.id}`,
        payment_mode: paymentStatus === "paid" ? (a.payment_gateway ? "online" : a.payment_method ?? null) : null,
        payment_reference: paymentStatus === "paid" ? a.payment_reference ?? null : null,
        practitioner_id: a.practitioner_id ?? null,
        patient_name: a.patient_name,
        service_name: a.service_name,
        date: a.date,
        amount: split.gross,
        commission_percent: money ? split.commission_percent : 0,
        commission_amount: money ? split.commission_amount : 0,
        net_amount: money ? split.net_amount : split.gross,
        settlement_status: split.settlement_status,
        settlement_label:
          paymentStatus === "pay_at_clinic" ? "Pay at Clinic"
          : paymentStatus === "refunded" ? "Refunded"
          : paymentStatus === "paid" ? split.settlement_label
          : "Pending Payment",
        payment_status: paymentStatus,
        status: a.status,
        is_mock: a.payment_gateway === "razorpay_mock",
      };
    });

  const transactions = [...invoiceTx, ...openApptTx].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return { invoices, transactions };
}

const inWindow = (d: string, from: string | null, to: string | null) => (!from || d >= from) && (!to || d <= to);

/** Same numbers as the get_billing_summary RPC, computed from the in-memory transactions. */
export function summarizeFallback(model: FallbackModel, p: SummaryParams): BillingSummary {
  const tx = model.transactions;
  const paid = tx.filter((t) => t.payment_status === "paid");
  const sum = (rows: TxRow[], f: (t: TxRow) => number) => rows.reduce((s, t) => s + f(t), 0);
  const card = paid.filter((t) => inWindow(t.date, p.cardFrom, p.cardTo));
  const win = paid.filter((t) => inWindow(t.date, p.from, p.to));
  const modes = {} as BillingSummary["modes"];
  for (const m of PAYMENT_MODES) {
    const rows = win.filter((t) => t.payment_mode === m);
    modes[m] = { count: rows.length, total: sum(rows, (t) => t.amount) };
  }
  const unrec = win.filter((t) => !t.payment_mode || !(PAYMENT_MODES as readonly string[]).includes(t.payment_mode));
  modes.unrecorded = { count: unrec.length, total: sum(unrec, (t) => t.amount) };
  const count = (s: string) => tx.filter((t) => t.payment_status === s).length;
  return {
    total_gross: sum(paid, (t) => t.amount),
    total_net: +sum(paid, (t) => t.net_amount).toFixed(2),
    day_gross: sum(paid.filter((t) => t.date === p.day), (t) => t.amount),
    week_gross: sum(paid.filter((t) => t.date >= p.weekFrom && t.date <= p.weekTo), (t) => t.amount),
    period_gross: sum(card, (t) => t.amount),
    period_net: +sum(card, (t) => t.net_amount).toFixed(2),
    modes,
    paid_total: sum(win, (t) => t.amount),
    counts: { paid: count("paid"), pending: count("pending"), pay_at_clinic: count("pay_at_clinic"), refunded: count("refunded"), total: tx.length },
    earliest_date: tx.reduce<string | null>((min, t) => (t.date && (!min || t.date < min) ? t.date : min), null),
    invoice_count: model.invoices.length,
  };
}

export type TxFilter = { from: string | null; to: string | null; status: string; mode: string; search?: string | null };

/** The list the page shows (period, status and mode filters), all rows. */
export function filterTransactions(tx: TxRow[], f: TxFilter): TxRow[] {
  const q = (f.search ?? "").trim().toLowerCase();
  return tx
    .filter((t) => inWindow(t.date, f.from, f.to))
    .filter((t) => f.status === "all" || t.payment_status === f.status)
    .filter((t) => f.mode === "all" || t.payment_mode === f.mode)
    .filter((t) => !q || `${t.patient_name} ${t.service_name} ${t.payment_reference ?? ""}`.toLowerCase().includes(q));
}
