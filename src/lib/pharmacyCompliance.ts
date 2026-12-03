/* eslint-disable @typescript-eslint/no-explicit-any -- RPCs/views not yet in generated types */
import { supabase } from "@/integrations/supabase/client";
import { csvCell } from "@/lib/pharmacy/inventoryList";

// Mirrors the limits in get_inspection_pack (20261203140000_pharmacy_06_compliance.sql); the
// database is the source of truth, this only gives an inline error before a doomed call.
export const MAX_INSPECTION_RANGE_DAYS = 366;

export type InspectionRangeResult =
  | { ok: true }
  | { ok: false; reason: "INVALID_DATE_RANGE" | "RANGE_TOO_WIDE" };

export function validateInspectionRange(from: Date, to: Date): InspectionRangeResult {
  if (from.getTime() > to.getTime()) {
    return { ok: false, reason: "INVALID_DATE_RANGE" };
  }
  const days = Math.round((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000));
  if (days > MAX_INSPECTION_RANGE_DAYS) {
    return { ok: false, reason: "RANGE_TOO_WIDE" };
  }
  return { ok: true };
}

export type LicenseAlertKind = "pharmacy_license" | "pharmacist_registration";

export interface LicenseAlert {
  kind: LicenseAlertKind;
  expiry: string; // ISO date
  daysRemaining: number; // negative once expired
}

export function licenseAlertLabel(kind: LicenseAlertKind): string {
  return kind === "pharmacy_license" ? "Pharmacy licence" : "Pharmacist registration";
}

export function licenseAlertSeverity(daysRemaining: number): "expired" | "warning" {
  return daysRemaining < 0 ? "expired" : "warning";
}

export interface LicenseDetails {
  pharmacy_license_number: string | null;
  pharmacy_license_expiry: string | null;
  pharmacist_registration_number: string | null;
  pharmacist_registration_expiry: string | null;
}

// RPCs and the register views are not in the generated types yet, so they go through `as any`
// like other newer RPCs in this codebase.
export async function fetchLicenseAlerts(doctorId: string): Promise<LicenseAlert[]> {
  const { data, error } = await supabase.rpc("get_pharmacy_license_alerts" as any, { _doctor_id: doctorId });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ kind: LicenseAlertKind; expiry: string; days_remaining: number }>).map((r) => ({
    kind: r.kind,
    expiry: r.expiry,
    daysRemaining: r.days_remaining,
  }));
}

export async function fetchLicenseDetails(doctorId: string): Promise<LicenseDetails | null> {
  const { data, error } = await (supabase as any)
    .from("pharmacy_settings")
    .select(
      "pharmacy_license_number, pharmacy_license_expiry, pharmacist_registration_number, pharmacist_registration_expiry",
    )
    .eq("doctor_id", doctorId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as LicenseDetails | null) ?? null;
}

export async function saveLicenseDetails(input: {
  licenseNumber: string;
  licenseExpiry: string | null;
  pharmacistRegNumber: string;
  pharmacistRegExpiry: string | null;
}): Promise<void> {
  const { error } = await supabase.rpc("set_pharmacy_license_details" as any, {
    _license_number: input.licenseNumber,
    _license_expiry: input.licenseExpiry,
    _pharmacist_reg_number: input.pharmacistRegNumber,
    _pharmacist_reg_expiry: input.pharmacistRegExpiry,
  });
  if (error) throw new Error(error.message);
}

export interface H1RegisterRow {
  sale_id: string;
  event_at: string;
  direction: "dispensed" | "returned";
  prescriber_name_snapshot: string | null;
  prescriber_address_snapshot: string | null;
  patient_id: string | null;
  item_id: string;
  item_name: string;
  qty: number;
  doctor_id: string;
}

export interface NdpsRegisterRow {
  movement_id: string;
  event_at: string;
  movement_type: "sale" | "return_in";
  item_id: string;
  item_name: string;
  qty_delta: number;
  doctor_id: string;
  running_balance: number;
}

export interface InspectionPack {
  h1_register: H1RegisterRow[];
  ndps_register: NdpsRegisterRow[];
  stock_movements: Array<Record<string, unknown>>;
  license_details: Partial<LicenseDetails> & Record<string, unknown>;
}

/** Whole pack for the range; logs the pull in pharmacy_access_log. Consumed by the export slot. */
export async function fetchInspectionPack(doctorId: string, from: string, to: string): Promise<InspectionPack> {
  const { data, error } = await supabase.rpc("get_inspection_pack" as any, {
    _doctor_id: doctorId,
    _from: from,
    _to: to,
  });
  if (error) throw new Error(error.message);
  return data as unknown as InspectionPack;
}

// Register reads: clinic-scoped by RLS (security_invoker views); the date filter is applied to
// returned rows only, so the NDPS running balance always covers full history.
export async function fetchH1Register(doctorId: string, from: string, to: string): Promise<H1RegisterRow[]> {
  const { data, error } = await (supabase as any)
    .from("pharmacy_h1_register")
    .select("*")
    .eq("doctor_id", doctorId)
    .gte("event_at", `${from}T00:00:00+05:30`)
    .lte("event_at", `${to}T23:59:59.999+05:30`)
    .order("event_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as H1RegisterRow[];
}

export async function fetchNdpsRegister(doctorId: string, from: string, to: string): Promise<NdpsRegisterRow[]> {
  const { data, error } = await (supabase as any)
    .from("pharmacy_ndps_register")
    .select("*")
    .eq("doctor_id", doctorId)
    .gte("event_at", `${from}T00:00:00+05:30`)
    .lte("event_at", `${to}T23:59:59.999+05:30`)
    .order("event_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as NdpsRegisterRow[];
}

// ---------------------------------------------------------------------------------------------
// Dispensing mode, Schedule K / X, NDPS forms 3D/3E/3H and day close
// (migration 20261204110000_pharmacy_modes_registers.sql). The database owns every rule; this
// file only calls the RPCs and shapes the rows for the screen and for CSV.
// ---------------------------------------------------------------------------------------------

export type DispensingMode = "licensed_pharmacy" | "doctor_dispensary";

export const DISPENSING_MODE_LABEL: Record<DispensingMode, string> = {
  doctor_dispensary: "Doctor dispensary (Schedule K)",
  licensed_pharmacy: "Licensed pharmacy",
};

export interface DispensingModeState {
  mode: DispensingMode | null;
  /** The mode only binds once the owner has confirmed it. */
  confirmed: boolean;
}

/** A clinic with no settings row, or one never confirmed, has no binding mode. */
export function parseDispensingMode(
  row: { dispensing_mode?: string | null; dispensing_mode_confirmed_at?: string | null } | null | undefined,
): DispensingModeState {
  const confirmed = !!row?.dispensing_mode_confirmed_at;
  const mode =
    row?.dispensing_mode === "doctor_dispensary" || row?.dispensing_mode === "licensed_pharmacy"
      ? row.dispensing_mode
      : null;
  return { mode: confirmed ? mode : null, confirmed: confirmed && mode !== null };
}

export async function fetchDispensingMode(doctorId: string): Promise<DispensingModeState> {
  const { data, error } = await supabase
    .from("pharmacy_settings")
    .select("dispensing_mode, dispensing_mode_confirmed_at")
    .eq("doctor_id", doctorId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return parseDispensingMode(data);
}

export async function setDispensingMode(mode: DispensingMode): Promise<void> {
  const { error } = await supabase.rpc("set_pharmacy_dispensing_mode", { _mode: mode });
  if (error) throw new Error(error.message);
}

export interface ModeChangeLogRow {
  id: string;
  from_mode: DispensingMode | null;
  to_mode: DispensingMode;
  changed_by: string | null;
  changed_at: string;
}

export async function fetchModeChangeLog(doctorId: string, limit = 5): Promise<ModeChangeLogRow[]> {
  const { data, error } = await supabase
    .from("pharmacy_mode_change_log")
    .select("id, from_mode, to_mode, changed_by, changed_at")
    .eq("doctor_id", doctorId)
    .order("changed_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as ModeChangeLogRow[];
}

export interface ScheduleKRow {
  sale_id: string;
  sale_line_id: string;
  label_number: number;
  sale_date: string;
  event_at: string;
  patient_name: string | null;
  patient_age: number | null;
  patient_gender: string | null;
  patient_address: string | null;
  item_name: string;
  strength: string | null;
  form: string | null;
  batch_number: string | null;
  qty: number;
  prescriber_name_snapshot: string | null;
  prescriber_address_snapshot: string | null;
  prescription_id: string | null;
}

export interface ScheduleXRow {
  sale_id: string;
  sale_line_id: string;
  sale_date: string;
  event_at: string;
  direction: "dispensed" | "returned";
  patient_name: string | null;
  prescriber_name_snapshot: string | null;
  prescriber_address_snapshot: string | null;
  item_name: string;
  strength: string | null;
  batch_number: string | null;
  qty: number;
  prescription_id: string | null;
  prescription_date: string | null;
}

export type NdpsFormCode = "3D" | "3E" | "3H";

export interface NdpsDispensedTo {
  patient_ref: string | null;
  name?: string | null;
  address?: string | null;
  qty: number;
}

export interface NdpsFormRow {
  form: NdpsFormCode;
  entry_date: string;
  item_id: string;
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
  dispensed_to: NdpsDispensedTo[] | null;
  authorised_limit: number | null;
  day_closed: boolean | null;
  closed_at: string | null;
  patient_id: string | null;
  patient_name: string | null;
  patient_address: string | null;
  patient_phone: string | null;
  illness: string | null;
  drug_qty: number | null;
  remarks: string | null;
  sale_id: string | null;
}

export type DayCloseStatus = "open" | "closed" | "closed_late_entries";

export interface DayCloseRow {
  close_date: string;
  item_id: string;
  item_name: string;
  movement_count: number;
  opening_stock: number;
  closing_stock: number;
  status: DayCloseStatus;
  closed_at: string | null;
  closed_by: string | null;
  late_entry_count: number;
}

export async function fetchScheduleK(doctorId: string, from: string, to: string): Promise<ScheduleKRow[]> {
  const { data, error } = await supabase.rpc("get_schedule_k_register", { _doctor_id: doctorId, _from: from, _to: to });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as ScheduleKRow[];
}

export async function fetchScheduleX(doctorId: string, from: string, to: string): Promise<ScheduleXRow[]> {
  const { data, error } = await supabase.rpc("get_schedule_x_register", { _doctor_id: doctorId, _from: from, _to: to });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as ScheduleXRow[];
}

export async function fetchNdpsForm(doctorId: string, form: NdpsFormCode, from: string, to: string): Promise<NdpsFormRow[]> {
  const { data, error } = await supabase.rpc("get_ndps_form_register", {
    _doctor_id: doctorId,
    _form: form,
    _from: from,
    _to: to,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as NdpsFormRow[];
}

export async function fetchDayCloseStatus(doctorId: string, from: string, to: string): Promise<DayCloseRow[]> {
  const { data, error } = await supabase.rpc("get_ndps_day_close_status", { _doctor_id: doctorId, _from: from, _to: to });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as DayCloseRow[];
}

/** Closes one IST day for every NDPS item that moved; returns how many items were closed. */
export async function closeNdpsDay(doctorId: string, date: string): Promise<number> {
  const { data, error } = await supabase.rpc("close_ndps_day", { _doctor_id: doctorId, _date: date });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

const COMPLIANCE_ERRORS: Record<string, string> = {
  INVALID_DATE_RANGE: "The start date must be on or before the end date.",
  RANGE_TOO_WIDE: "Choose a range of at most one year.",
  PERMISSION_DENIED: "You do not have permission to do that.",
  INVALID_FORM: "Choose Form 3D, 3E or 3H.",
  DATE_IN_FUTURE: "A day cannot be closed before it has happened.",
  NOTHING_TO_CLOSE: "No narcotic stock moved on that day, so there is nothing to close.",
  ALREADY_CLOSED: "That day is already closed.",
  MODE_INVALID: "That dispensing mode is not valid.",
};

/** Friendly text for a database error code (the code is the RPC's exception message). */
export function complianceErrorMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  for (const code of Object.keys(COMPLIANCE_ERRORS)) if (text.includes(code)) return COMPLIANCE_ERRORS[code];
  return "Something went wrong. Please try again.";
}

/** Today in India (the day the registers and day close run on), as yyyy-mm-dd. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 'dd/mm/yyyy, hh:mm' in IST for the printed header. */
export function istStamp(now: Date = new Date()): string {
  return now.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
}

/** dd/mm/yyyy from a yyyy-mm-dd date or an ISO timestamp, no timezone shifting of plain dates. */
export function dmy(value: string | null | undefined): string {
  if (!value) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

export const NOT_RECORDED = "Not recorded";

/**
 * Columns the database cannot fill, shown as "Not recorded" rather than left blank so an
 * inspector sees they are known gaps and not errors.
 */
export const NDPS_UNRECORDED_NOTE = [
  "authorised limit (no such setting exists)",
  "supplier invoice or consignment note number (only the goods-received number is stored)",
  "patient registration numbers (Form 3F) and registration with another practitioner",
  "signatures and the name or designation of the person in charge (sign the printed form)",
];

export interface NdpsItemGroup {
  itemId: string;
  title: string;
  rows: NdpsFormRow[];
}

/** One group per drug (NDPS rules ask for a separate record per drug), sorted by name, rows by date. */
export function groupNdpsByItem(rows: NdpsFormRow[]): NdpsItemGroup[] {
  const map = new Map<string, NdpsItemGroup>();
  for (const r of rows) {
    const g = map.get(r.item_id) ?? {
      itemId: r.item_id,
      title: r.strength ? `${r.item_name} ${r.strength}` : r.item_name,
      rows: [],
    };
    g.rows.push(r);
    map.set(r.item_id, g);
  }
  const groups = [...map.values()];
  for (const g of groups) g.rows.sort((a, b) => a.entry_date.localeCompare(b.entry_date));
  return groups.sort((a, b) => a.title.localeCompare(b.title));
}

/** "Name (2)" per patient for Form 3D; Form 3H carries only a patient reference. */
export function dispensedToText(list: NdpsDispensedTo[] | null | undefined, form: NdpsFormCode): string {
  if (!list || list.length === 0) return "-";
  return list
    .map((d) => {
      const who = form === "3D" ? d.name || "Unnamed patient" : `Ref ${(d.patient_ref ?? "").slice(0, 8) || "unknown"}`;
      return `${who} (${d.qty})`;
    })
    .join("; ");
}

export interface DayGroup {
  date: string;
  items: DayCloseRow[];
  status: DayCloseStatus;
  openCount: number;
}

/** Days newest first; a day is "open" while any item that moved is still unclosed. */
export function groupDayClose(rows: DayCloseRow[]): DayGroup[] {
  const map = new Map<string, DayCloseRow[]>();
  for (const r of rows) map.set(r.close_date, [...(map.get(r.close_date) ?? []), r]);
  return [...map.entries()]
    .map(([date, items]) => {
      const openCount = items.filter((i) => i.status === "open").length;
      const status: DayCloseStatus =
        openCount > 0 ? "open" : items.some((i) => i.status === "closed_late_entries") ? "closed_late_entries" : "closed";
      return { date, items, status, openCount };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Days before today that still have an open NDPS item: these are the ones to warn about. */
export function countOpenPastDays(rows: DayCloseRow[], today: string): number {
  return groupDayClose(rows).filter((g) => g.status === "open" && g.date < today).length;
}

// ---- CSV (cells are formula-safe via csvCell) -----------------------------------------------

const csvLine = (cells: unknown[]) => cells.map(csvCell).join(",");
const withHead = (head: string[], rows: unknown[][]) => [csvLine(head), ...rows.map(csvLine)].join("\r\n");

export function scheduleKToCsv(rows: ScheduleKRow[]): string {
  return withHead(
    ["Label number", "Date", "Patient", "Age", "Gender", "Address", "Medicine", "Strength", "Form", "Batch", "Qty", "Prescriber", "Prescriber address"],
    rows.map((r) => [r.label_number, dmy(r.sale_date), r.patient_name ?? "", r.patient_age ?? "", r.patient_gender ?? "", r.patient_address ?? "", r.item_name, r.strength ?? "", r.form ?? "", r.batch_number ?? "", r.qty, r.prescriber_name_snapshot ?? "", r.prescriber_address_snapshot ?? ""]),
  );
}

export function scheduleXToCsv(rows: ScheduleXRow[]): string {
  return withHead(
    ["Date", "Direction", "Patient", "Prescriber", "Prescriber address", "Medicine", "Strength", "Batch", "Qty", "Prescription date"],
    rows.map((r) => [dmy(r.sale_date), r.direction, r.patient_name ?? "", r.prescriber_name_snapshot ?? "", r.prescriber_address_snapshot ?? "", r.item_name, r.strength ?? "", r.batch_number ?? "", r.qty, dmy(r.prescription_date)]),
  );
}

export function ndpsFormToCsv(rows: NdpsFormRow[], form: NdpsFormCode): string {
  if (form === "3E") {
    return withHead(
      ["Drug", "Date", "Patient", "Address", "Phone", "Illness", "Qty", "Remarks", "Registration number"],
      rows.map((r) => [r.strength ? `${r.item_name} ${r.strength}` : r.item_name, dmy(r.entry_date), r.patient_name ?? "", r.patient_address ?? "", r.patient_phone ?? "", r.illness || NOT_RECORDED, r.drug_qty ?? "", r.remarks ?? "", NOT_RECORDED]),
    );
  }
  return withHead(
    ["Drug", "Date", "Opening stock", "Received", "Received from", "Goods-received no.", "Supplier invoice no.", "Dispensed", "Dispensed to", "Returned", "Other adjustments", "Closing stock", "Authorised limit", "Day closed"],
    rows.map((r) => [r.strength ? `${r.item_name} ${r.strength}` : r.item_name, dmy(r.entry_date), r.opening_stock ?? "", r.qty_received ?? 0, r.received_from ?? "", r.document_ref ?? "", NOT_RECORDED, r.qty_dispensed ?? 0, dispensedToText(r.dispensed_to, form), r.qty_returned ?? 0, r.qty_other_adjustments ?? 0, r.closing_stock ?? "", r.authorised_limit ?? NOT_RECORDED, r.day_closed ? "Yes" : "No"]),
  );
}

export function dayCloseToCsv(rows: DayCloseRow[]): string {
  return withHead(
    ["Date", "Medicine", "Movements", "Opening stock", "Closing stock", "Status", "Closed at", "Entries after close"],
    rows.map((r) => [dmy(r.close_date), r.item_name, r.movement_count, r.opening_stock, r.closing_stock, r.status, r.closed_at ?? "", r.late_entry_count]),
  );
}
