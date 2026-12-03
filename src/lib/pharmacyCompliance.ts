/* eslint-disable @typescript-eslint/no-explicit-any -- RPCs/views not yet in generated types */
import { supabase } from "@/integrations/supabase/client";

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
