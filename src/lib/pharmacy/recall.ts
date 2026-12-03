import { csvCell } from "@/lib/pharmacy/inventoryList";
import { escapeHtml, formatIstDateTime } from "@/lib/pharmacy/saleReceipt";
import { recallReasonLabel, type RecallHistoryRow, type RecallReason, type RecallResult } from "@/lib/pharmacy/procurement";
// Row shape of get_batch_recall_trace (supabase/migrations/20261203170000_pharmacy_07c_recall_trace.sql).
// Keep in sync by hand: the generated types.ts does not know this RPC yet.

export interface RecallTraceRow {
  sale_id: string;
  sale_date: string;
  patient_id: string | null;
  patient_name: string | null;
  patient_phone: string | null;
  patient_record_missing: boolean;
  qty: number;
}

export type RecallRowKind = "reachable" | "anonymous" | "record_missing" | "no_phone";

/** Same rules as enqueue_batch_recall_notifications: a named patient with a record and a phone. */
export function classifyRecallRow(row: RecallTraceRow): RecallRowKind {
  if (!row.patient_id) return "anonymous";
  if (row.patient_record_missing) return "record_missing";
  if (!(row.patient_phone ?? "").trim()) return "no_phone";
  return "reachable";
}

export interface RecallSummary {
  /** Distinct patients who will get a message (one per patient however many sales). */
  reachablePatients: number;
  anonymousSales: number;
  recordMissingSales: number;
  noPhoneSales: number;
  totalSales: number;
}

export function summarizeRecallTrace(rows: RecallTraceRow[]): RecallSummary {
  const reachable = new Set<string>();
  const summary: RecallSummary = {
    reachablePatients: 0, anonymousSales: 0, recordMissingSales: 0, noPhoneSales: 0,
    totalSales: new Set(rows.map((r) => r.sale_id)).size,
  };
  for (const r of rows) {
    const kind = classifyRecallRow(r);
    if (kind === "reachable") reachable.add(r.patient_id as string);
    else if (kind === "anonymous") summary.anonymousSales += 1;
    else if (kind === "record_missing") summary.recordMissingSales += 1;
    else summary.noPhoneSales += 1;
  }
  summary.reachablePatients = reachable.size;
  return summary;
}

// ---- recall screen helpers ------------------------------------------------------------------


export const RECALL_NOTE_MAX = 500;

export const RECALL_KIND_LABEL: Record<RecallRowKind, string> = {
  reachable: "Will be notified",
  anonymous: "Anonymous sale, cannot notify",
  record_missing: "Patient record no longer available",
  no_phone: "No phone number on record",
};

/** True when what was typed is the batch number (any case, surrounding spaces ignored). */
export const confirmationMatches = (typed: string, batchNumber: string): boolean =>
  typed.trim().length > 0 && typed.trim().toLowerCase() === batchNumber.trim().toLowerCase();

/** First problem with the reason and note, or null when the recall can go ahead. */
export function recallFormIssue(reason: RecallReason | "", note: string): string | null {
  if (!reason) return "Choose a reason for the recall.";
  if (note.length > RECALL_NOTE_MAX) return `The note can be at most ${RECALL_NOTE_MAX} characters.`;
  if (reason === "other" && !note.trim()) return "Add a note when the reason is Other.";
  return null;
}

const line = (cells: unknown[]) => cells.map(csvCell).join(",");
const csvDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });

/** Everyone who bought the batch, for calling by hand (reachable and not). */
export function contactListToCsv(rows: RecallTraceRow[]): string {
  const lines = [line(["Name", "Phone", "Date", "Qty", "Status"])];
  for (const r of rows) {
    const kind = classifyRecallRow(r);
    lines.push(line([r.patient_name ?? (kind === "anonymous" ? "Anonymous" : ""), (r.patient_phone ?? "").trim(), csvDate(r.sale_date), r.qty, RECALL_KIND_LABEL[kind]]));
  }
  return lines.join("\r\n");
}

export const deliveryWords = (d: { sent: number; waiting: number; failed: number }) =>
  `Sent ${d.sent}, waiting ${d.waiting}, failed ${d.failed}`;

export function recallHistoryToCsv(rows: RecallHistoryRow[]): string {
  const lines = [line(["Date", "Medicine", "Batch", "Expiry", "Supplier", "Reason", "Note", "Stock zeroed", "Sales", "Patients notified", "Anonymous sales", "Unreachable sales", "Sent", "Waiting", "Failed"])];
  for (const r of rows) {
    lines.push(line([
      csvDate(r.created_at), r.strength ? `${r.item_name} ${r.strength}` : r.item_name, r.batch_number, r.expiry_date ?? "",
      r.supplier_name ?? "", recallReasonLabel(r.reason_code), r.note ?? "", r.stock_zeroed, r.sales_count, r.patients_notified,
      r.anonymous_sales, r.unreachable_sales, r.delivery.sent, r.delivery.waiting, r.delivery.failed,
    ]));
  }
  return lines.join("\r\n");
}

export interface RecallRecordInput {
  itemName: string; strength: string | null; batchNumber: string; expiryDate: string | null;
  reason: RecallReason; note: string; result: RecallResult; at?: Date;
}

/** Small self-contained HTML record of a recall, for printing. Every dynamic value is escaped. */
export function buildRecallRecordHtml(i: RecallRecordInput): string {
  const e = escapeHtml;
  const row = (k: string, v: unknown) => `<tr><th>${e(k)}</th><td>${e(v)}</td></tr>`;
  const medicine = i.strength ? `${i.itemName} ${i.strength}` : i.itemName;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Recall record ${e(i.batchNumber)}</title><style>
body{font-family:Arial,sans-serif;font-size:13px;color:#111;margin:24px;max-width:600px}
h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:12px}
th,td{padding:6px 8px;border:1px solid #bbb;text-align:left;vertical-align:top}th{width:40%;background:#f3f3f3}
</style></head><body><h1>Drug recall record</h1><div>${e(formatIstDateTime((i.at ?? new Date()).toISOString()))}</div><table>
${row("Medicine", medicine)}${row("Batch number", i.batchNumber)}${row("Expiry", i.expiryDate ?? "")}
${row("Reason", recallReasonLabel(i.reason))}${row("Note", i.note.trim())}
${row("Stock set to zero", i.result.stock_zeroed)}${row("Patients messaged on WhatsApp", i.result.patients_notified)}
${row("Anonymous sales (not reachable)", i.result.anonymous_sales)}${row("Sales with no usable phone", i.result.unreachable_sales)}
${row("Return stock to", i.result.supplier_name ?? "No supplier on record")}${row("Recall reference", i.result.recall_id)}
</table></body></html>`;
}
