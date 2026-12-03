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
