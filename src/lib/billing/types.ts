/* eslint-disable @typescript-eslint/no-explicit-any -- untyped door to RPCs and legacy rows */
export type Invoice = {
  id: string;
  invoice_number: string;
  patient_name: string;
  service_name: string;
  amount: number;
  gst_rate: number;
  gst_amount: number;
  total_amount: number;
  clinic_gstin: string | null;
  status: string;
  created_at: string;
  appointment_id: string;
  /** Doctor who saw the patient, snapshotted when the invoice was made (null = unknown). */
  practitioner_id?: string | null;
  commission_percent?: number | null;
  commission_amount?: number | null;
  net_amount?: number | null;
  refunded_at?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
};

export type LedgerRow = {
  id: string;
  payment_id?: string | null;
  appointment_id: string;
  gross_amount: number;
  commission_percent: number;
  commission_amount: number;
  doctor_share: number;
  paid?: boolean;
  refunded?: boolean;
  refunded_at?: string | null;
  created_at?: string;
};

export type PaymentRow = {
  id: string;
  appointment_id: string;
  amount: number;
  status?: string;
  transfer_status?: string | null;
  commission_percent?: number | null;
  commission_amount?: number | null;
  doctor_share?: number | null;
  created_at?: string;
};

export type SettlementStatus = "settled" | "pending_settlement" | "failed" | "refunded" | "pay_at_clinic";

export type TxRow = {
  key: string;
  patient_name: string;
  service_name: string;
  date: string;
  amount: number;
  commission_percent: number;
  commission_amount: number;
  net_amount: number;
  settlement_status: SettlementStatus;
  settlement_label: string;
  payment_status: "paid" | "pending" | "refunded" | "pay_at_clinic";
  status: string;
  is_mock: boolean;
  /** cash / upi / card / online / other; null when the payment is unpaid or was never recorded. */
  payment_mode: string | null;
  payment_reference: string | null;
  practitioner_id: string | null;
};

export const PAYMENT_MODES = ["cash", "upi", "card", "online"] as const;

export type ModeBucket = { count: number; total: number };

export type BillingSummary = {
  total_gross: number;
  total_net: number;
  day_gross: number;
  week_gross: number;
  period_gross: number;
  period_net: number;
  modes: Record<"cash" | "upi" | "card" | "online" | "unrecorded", ModeBucket>;
  paid_total: number;
  counts: { paid: number; pending: number; pay_at_clinic: number; refunded: number; total: number };
  /** Earliest transaction day (yyyy-MM-dd) or null when there are none. */
  earliest_date: string | null;
  invoice_count: number;
};

export type SummaryParams = {
  /** Transactions period, yyyy-MM-dd (null = all time). Drives the mode split. */
  from: string | null;
  to: string | null;
  /** Month-card period (null = all time). */
  cardFrom: string | null;
  cardTo: string | null;
  day: string;
  weekFrom: string;
  weekTo: string;
  /** Doctor scope. */
  practitionerId: string | null;
  unattributed: boolean;
};

export type RawBilling = {
  appointments: any[];
  invoices: Invoice[];
  ledger: LedgerRow[];
  payments: PaymentRow[];
};
