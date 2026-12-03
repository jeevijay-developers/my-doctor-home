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

export type InspectionPackData = {
  h1_register: H1Row[];
  ndps_register: NdpsRow[];
  stock_movements: MovementRow[];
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
