// Pure formatting of Module 6's get_inspection_pack() jsonb result into a downloadable CSV.
// No data is computed here: every row comes straight from the RPC result. Field names mirror the
// pharmacy_h1_register / pharmacy_ndps_register views and pharmacy_stock_movements rows.
import { csvRow } from "./csv";

export type H1Row = {
  sale_id: string;
  event_at: string;
  direction: string; // 'dispensed' | 'returned'
  prescriber_name_snapshot: string | null;
  prescriber_address_snapshot: string | null;
  patient_id: string | null;
  item_id: string;
  item_name: string;
  qty: number;
};

export type NdpsRow = {
  movement_id: string;
  event_at: string;
  movement_type: string;
  item_id: string;
  item_name: string;
  qty_delta: number;
  running_balance: number;
};

export type MovementRow = {
  id: string;
  created_at: string;
  item_id: string;
  item_name?: string | null;
  movement_type: string;
  qty_delta: number;
  reason?: string | null;
};

export type LicenseDetails = {
  pharmacy_license_number?: string | null;
  pharmacy_license_expiry?: string | null;
  pharmacist_registration_number?: string | null;
  pharmacist_registration_expiry?: string | null;
};

export type ScheduleKPackRow = {
  label_number: number;
  sale_date: string;
  patient_name: string | null;
  patient_age: number | null;
  patient_gender: string | null;
  item_name: string;
  strength: string | null;
  batch_number: string | null;
  qty: number;
  prescriber_name_snapshot: string | null;
};

export type ScheduleXPackRow = {
  sale_date: string;
  direction: string;
  patient_name: string | null;
  prescriber_name_snapshot: string | null;
  item_name: string;
  strength: string | null;
  batch_number: string | null;
  qty: number;
};

/** One row of get_ndps_form_register (3D/3H daily account, or 3E per patient). */
export type NdpsFormPackRow = {
  entry_date: string;
  item_name: string;
  strength: string | null;
  opening_stock: number | null;
  qty_received: number | null;
  received_from: string | null;
  document_ref: string | null;
  qty_dispensed: number | null;
  qty_returned: number | null;
  qty_other_adjustments: number | null;
  closing_stock: number | null;
  authorised_limit: number | null;
  day_closed: boolean | null;
  patient_name: string | null;
  patient_address: string | null;
  patient_phone: string | null;
  illness: string | null;
  drug_qty: number | null;
  remarks: string | null;
};

export type DayClosePackRow = {
  close_date: string;
  item_name: string;
  movement_count: number;
  opening_stock: number;
  closing_stock: number;
  status: string;
  late_entry_count: number;
};

export type ModeChangePackRow = { from_mode: string | null; to_mode: string; changed_at: string };

export type InspectionPackData = {
  h1_register: H1Row[];
  ndps_register: NdpsRow[];
  stock_movements: MovementRow[];
  /** Added with the dispensing-mode migration; older packs and mocks omit them. */
  dispensing_mode?: string | null;
  schedule_k_register?: ScheduleKPackRow[];
  schedule_x_register?: ScheduleXPackRow[];
  ndps_form_3d?: NdpsFormPackRow[];
  ndps_form_3e?: NdpsFormPackRow[];
  ndps_form_3h?: NdpsFormPackRow[];
  ndps_day_close_status?: DayClosePackRow[];
  mode_change_log?: ModeChangePackRow[];
  retention_notes?: Record<string, string>;
  /** `{}` when the clinic never saved details; null is tolerated too. */
  license_details: LicenseDetails | null;
};

const MAX_RANGE_DAYS = 366; // same cap as get_inspection_pack

export const NOT_SET = "Not set";
export const EMPTY_NOTICE = "No records in this period";

/** 'YYYY-MM-DD' of an ISO timestamp (the RPC filters by the same date prefix). */
export function packDate(ts: string | null | undefined): string {
  return ts ? ts.slice(0, 10) : "";
}

function licenseLines(license: LicenseDetails | null): string[] {
  const field = (label: string, value: string | null | undefined) =>
    csvRow([label, value && value.trim() !== "" ? value : NOT_SET]);
  return [
    "License Details",
    field("Pharmacy License Number", license?.pharmacy_license_number),
    field("Pharmacy License Expiry", license?.pharmacy_license_expiry),
    field("Pharmacist Registration Number", license?.pharmacist_registration_number),
    field("Pharmacist Registration Expiry", license?.pharmacist_registration_expiry),
    "",
  ];
}

function sectionLines(title: string, header: string[], rows: unknown[][]): string[] {
  const lines = [title, csvRow(header)];
  if (rows.length === 0) lines.push(EMPTY_NOTICE);
  else for (const row of rows) lines.push(csvRow(row));
  lines.push("");
  return lines;
}

const NR = "Not recorded";
const named = (name: string, strength: string | null | undefined) => (strength ? `${name} ${strength}` : name);

/** Titles shared by the CSV and the on-screen / PDF pack so the two never drift. */
export const RETENTION_LABELS: Record<string, string> = {
  schedule_h1: "Schedule H1",
  ndps_forms: "NDPS forms",
  schedule_k: "Schedule K",
  schedule_x: "Schedule X",
};

export function ndpsDailyHead(): string[] {
  return ["Date", "Drug", "Opening", "Received", "Received From", "Goods Received No", "Supplier Invoice No", "Dispensed", "Returned", "Other Adjustments", "Closing", "Authorised Limit", "Day Closed"];
}
export function ndpsDailyCells(r: NdpsFormPackRow): unknown[] {
  return [packDate(r.entry_date), named(r.item_name, r.strength), r.opening_stock ?? "", r.qty_received ?? 0, r.received_from || "", r.document_ref || "", NR, r.qty_dispensed ?? 0, r.qty_returned ?? 0, r.qty_other_adjustments ?? 0, r.closing_stock ?? "", r.authorised_limit ?? NR, r.day_closed ? "Yes" : "No"];
}
export function ndpsPatientHead(): string[] {
  return ["Date", "Drug", "Patient", "Address", "Phone", "Illness", "Qty", "Remarks", "Registration Number"];
}
export function ndpsPatientCells(r: NdpsFormPackRow): unknown[] {
  return [packDate(r.entry_date), named(r.item_name, r.strength), r.patient_name || "", r.patient_address || "", r.patient_phone || "", r.illness || NR, r.drug_qty ?? "", r.remarks || "", NR];
}

export function buildInspectionPackCsv(data: InspectionPackData): string {
  const lines: string[] = [
    ...licenseLines(data.license_details),
    ...sectionLines(
      "Schedule H1 Register",
      ["Date", "Direction", "Prescriber Name", "Prescriber Address", "Item", "Qty"],
      data.h1_register.map((r) => [
        packDate(r.event_at),
        r.direction,
        r.prescriber_name_snapshot || NOT_SET,
        r.prescriber_address_snapshot || NOT_SET,
        r.item_name,
        r.qty,
      ]),
    ),
    ...sectionLines(
      "NDPS Register",
      ["Date", "Item", "Movement Type", "Qty Delta", "Running Balance"],
      data.ndps_register.map((r) => [packDate(r.event_at), r.item_name, r.movement_type, r.qty_delta, r.running_balance]),
    ),
    ...sectionLines(
      "Stock Movement Log",
      ["Date", "Item", "Movement Type", "Qty Delta", "Reason"],
      data.stock_movements.map((r) => [
        packDate(r.created_at),
        r.item_name || r.item_id,
        r.movement_type,
        r.qty_delta,
        r.reason ?? "",
      ]),
    ),
  ];

  // New registers (only when the pack carries them, so older packs export exactly as before).
  if (data.dispensing_mode !== undefined) {
    lines.push("Dispensing Mode", csvRow([data.dispensing_mode ?? "Not confirmed"]), "");
  }
  if (data.schedule_k_register && (data.dispensing_mode === "doctor_dispensary" || data.schedule_k_register.length > 0)) {
    lines.push(
      ...sectionLines(
        "Schedule K Register",
        ["Label Number", "Date", "Patient", "Age", "Gender", "Medicine", "Batch", "Qty", "Prescriber"],
        data.schedule_k_register.map((r) => [r.label_number, packDate(r.sale_date), r.patient_name || "", r.patient_age ?? "", r.patient_gender || "", named(r.item_name, r.strength), r.batch_number || "", r.qty, r.prescriber_name_snapshot || NOT_SET]),
      ),
    );
  }
  const forms: Array<[string, NdpsFormPackRow[] | undefined, boolean]> = [
    ["NDPS Form 3D (daily account)", data.ndps_form_3d, false],
    ["NDPS Form 3E (per patient)", data.ndps_form_3e, true],
    ["NDPS Form 3H (daily account, reduced)", data.ndps_form_3h, false],
  ];
  for (const [title, rows, perPatient] of forms) {
    if (!rows) continue;
    lines.push(...sectionLines(title, perPatient ? ndpsPatientHead() : ndpsDailyHead(), rows.map(perPatient ? ndpsPatientCells : ndpsDailyCells)));
  }
  if (data.schedule_x_register) {
    lines.push(
      ...sectionLines(
        "Schedule X Register",
        ["Date", "Direction", "Patient", "Prescriber", "Medicine", "Batch", "Qty"],
        data.schedule_x_register.map((r) => [packDate(r.sale_date), r.direction, r.patient_name || "", r.prescriber_name_snapshot || NOT_SET, named(r.item_name, r.strength), r.batch_number || "", r.qty]),
      ),
    );
  }
  if (data.ndps_day_close_status) {
    lines.push(
      ...sectionLines(
        "NDPS Day Close",
        ["Date", "Medicine", "Movements", "Opening", "Closing", "Status", "Entries After Close"],
        data.ndps_day_close_status.map((r) => [packDate(r.close_date), r.item_name, r.movement_count, r.opening_stock, r.closing_stock, r.status, r.late_entry_count]),
      ),
    );
  }
  if (data.mode_change_log) {
    lines.push(
      ...sectionLines(
        "Dispensing Mode Changes",
        ["Date", "From", "To"],
        data.mode_change_log.map((r) => [packDate(r.changed_at), r.from_mode ?? "Not confirmed", r.to_mode]),
      ),
    );
  }
  if (data.retention_notes) {
    lines.push(
      "Record Retention",
      ...Object.entries(data.retention_notes).map(([k, v]) => csvRow([RETENTION_LABELS[k] ?? k, v])),
      "",
      "Not recorded in the app: authorised limit, supplier invoice or consignment note number, patient registration numbers (Form 3F), signatures. Complete these on the printed form.",
      "",
    );
  }
  return lines.join("\n");
}

/** Returns an error message for a bad range, or null. Server re-validates; this just saves a round trip. */
export function validateInspectionRange(from: string, to: string): string | null {
  if (!from || !to) return "Choose both a start and an end date.";
  if (to < from) return "The end date must be on or after the start date.";
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days > MAX_RANGE_DAYS) return `Choose a range of at most ${MAX_RANGE_DAYS} days.`;
  return null;
}
