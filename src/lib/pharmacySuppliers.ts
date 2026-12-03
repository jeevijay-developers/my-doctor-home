import { supabase } from "@/integrations/supabase/client";

// Types + thin RPC wrappers for Pharmacy Module 2 (suppliers, purchase orders, GRN).
// Mirrors supabase/migrations/20261203100000_pharmacy_02_procurement.sql. The generated Supabase
// types do not know these tables/RPCs yet, so calls go through a loose client (same approach as
// other recently added RPCs in this repo). Every write is an RPC; the tables are read-only to clients.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface PharmacySupplier {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  is_active: boolean;
}

export type PoStatus = "draft" | "sent" | "partially_received" | "received" | "cancelled";

export interface PharmacyPurchaseOrder {
  id: string;
  supplier_id: string;
  po_number: string;
  status: PoStatus;
  order_date: string;
  expected_date: string | null;
}

export interface PharmacyPoLine {
  id: string;
  po_id: string;
  item_id: string;
  ordered_qty: number;
  unit_cost: number;
  received_qty: number;
}

export interface PharmacyPOLineInput {
  item_id: string;
  ordered_qty: number;
  unit_cost: number;
}

export interface PharmacyGRNLineInput {
  po_line_id?: string;
  item_id: string;
  batch_number: string;
  expiry_date: string; // YYYY-MM-DD
  manufacturing_date?: string;
  received_qty: number;
  unit_cost: number;
  mrp: number;
  shelf_location?: string;
}

export interface SupplierInput {
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Pure helper: line total shown on the PO form before submit. */
export function calculatePoLineTotal(line: PharmacyPOLineInput): number {
  return round2(line.ordered_qty * line.unit_cost);
}

export function calculatePoTotal(lines: PharmacyPOLineInput[]): number {
  return round2(lines.reduce((sum, l) => sum + calculatePoLineTotal(l), 0));
}

export const canReceiveAgainst = (status: PoStatus) =>
  status === "draft" || status === "sent" || status === "partially_received";

export const canCancelPo = (status: PoStatus) => status === "draft" || status === "sent";

const ERROR_MESSAGES: Record<string, string> = {
  NOT_AUTHORIZED: "You do not have permission to do this.",
  FEATURE_NOT_AVAILABLE: "The pharmacy module is not enabled for this clinic.",
  NAME_REQUIRED: "Enter a name.",
  NAME_TOO_LONG: "That name is too long.",
  PHONE_INVALID: "Enter a valid phone number.",
  EMAIL_INVALID: "Enter a valid email address.",
  GSTIN_INVALID: "Enter a valid 15-character GSTIN.",
  DUPLICATE_SUPPLIER: "A supplier with this name already exists.",
  SUPPLIER_NOT_FOUND: "That supplier was not found or is inactive.",
  LINES_REQUIRED: "Add at least one line.",
  TOO_MANY_LINES: "Too many lines in one go (maximum 200).",
  EXPECTED_DATE_INVALID: "The expected date cannot be in the past.",
  ITEM_NOT_FOUND_OR_INACTIVE: "One of the items was not found or is inactive.",
  ITEM_NOT_FOUND_FOR_CLINIC: "One of the items does not belong to this clinic.",
  INVALID_QTY: "Quantity must be greater than zero.",
  INVALID_COST: "Cost cannot be negative.",
  INVALID_MRP: "MRP must be greater than zero.",
  INVALID_INPUT: "Some values are missing or not valid.",
  PO_NOT_FOUND: "That purchase order was not found.",
  PO_CANCELLED: "This purchase order was cancelled, so nothing can be received against it.",
  PO_ALREADY_CANCELLED: "This purchase order is already cancelled.",
  PO_ALREADY_RECEIVED: "This purchase order has already been fully received.",
  PO_ALREADY_FULLY_RECEIVED: "This purchase order has already been fully received.",
  PO_SUPPLIER_MISMATCH: "This purchase order belongs to a different supplier.",
  PO_LINE_NOT_FOUND: "A purchase order line was not found.",
  PO_LINE_PO_MISMATCH: "A line does not belong to this purchase order.",
  PO_LINE_ITEM_MISMATCH: "A received item does not match its purchase order line.",
  INVALID_TRANSITION: "That status change is not allowed.",
  INVALID_STATUS: "That status is not valid.",
  STATUS_SET_BY_RECEIPT_ONLY: "Receiving stock sets this status automatically.",
  EXPIRY_NOT_AFTER_RECEIPT: "The expiry date must be after the day it is received.",
  MANUFACTURING_AFTER_EXPIRY: "The manufacturing date cannot be after the expiry date.",
  BATCH_EXPIRY_MISMATCH: "This batch number already exists with a different expiry date.",
};

/** Turns a database error code into plain words. Unknown text is never shown to the user. */
export function procurementErrorMessage(error: { message?: string } | null | undefined): string {
  const code = (error?.message ?? "").trim();
  return ERROR_MESSAGES[code] ?? "Something went wrong. Please try again.";
}

/** Client-side mirror of the main GRN line rules (the database re-checks everything). */
export function validateGrnLine(line: PharmacyGRNLineInput, receivedDate: string): string | null {
  if (!line.item_id) return "Choose an item.";
  if (!line.batch_number.trim()) return "Enter a batch number.";
  if (!line.expiry_date) return "Enter an expiry date.";
  if (line.expiry_date <= receivedDate) return "Expiry must be after today.";
  if (line.manufacturing_date && line.manufacturing_date > line.expiry_date) {
    return "Manufacturing date cannot be after expiry.";
  }
  if (!(line.received_qty > 0)) return "Quantity must be greater than zero.";
  if (!(line.unit_cost >= 0)) return "Cost cannot be negative.";
  if (!(line.mrp > 0)) return "MRP must be greater than zero.";
  return null;
}

export async function saveSupplier(
  id: string | null,
  input: SupplierInput,
  isActive: boolean | null = null,
): Promise<string> {
  const { data, error } = await db.rpc("upsert_pharmacy_supplier", {
    _id: id,
    _name: input.name,
    _contact_person: input.contact_person,
    _phone: input.phone,
    _email: input.email,
    _gstin: input.gstin,
    _address: input.address,
    _is_active: isActive,
  });
  if (error) throw error;
  return data as string;
}

export async function createPurchaseOrder(
  supplierId: string,
  lines: PharmacyPOLineInput[],
  expectedDate: string | null = null,
): Promise<string> {
  const { data, error } = await db.rpc("create_purchase_order", {
    _supplier_id: supplierId,
    _lines: lines,
    _expected_date: expectedDate,
  });
  if (error) throw error;
  return data as string;
}

export async function updatePoStatus(poId: string, status: PoStatus): Promise<void> {
  const { error } = await db.rpc("update_po_status", { _po_id: poId, _status: status });
  if (error) throw error;
}

export async function receiveGrn(
  poId: string | null,
  supplierId: string,
  lines: PharmacyGRNLineInput[],
): Promise<string> {
  const { data, error } = await db.rpc("receive_grn", {
    _po_id: poId,
    _supplier_id: supplierId,
    _lines: lines,
  });
  if (error) throw error;
  return data as string;
}

// ---------------------------------------------------------------- supplier form validation
// Client-side mirror of the server rules (the database re-checks everything).
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface SupplierFormValues extends SupplierInput {
  drug_licence_no: string;
  credit_days: string; // kept as text so the field can be empty
  notes: string;
}
export type SupplierFormErrors = Partial<Record<keyof SupplierFormValues, string>>;

export function validateSupplierForm(v: SupplierFormValues): SupplierFormErrors {
  const e: SupplierFormErrors = {};
  if (!v.name.trim()) e.name = "Enter a supplier name.";
  else if (v.name.trim().length > 200) e.name = "That name is too long.";
  const phone = v.phone.trim();
  if (phone) {
    const digits = phone.replace(/\D/g, "");
    if (!/^[0-9+\s()-]+$/.test(phone) || digits.length < 7 || digits.length > 15) {
      e.phone = "Enter a phone number with 7 to 15 digits.";
    }
  }
  const email = v.email.trim();
  if (email && !EMAIL_RE.test(email)) e.email = "Enter a valid email address.";
  const gstin = v.gstin.trim().toUpperCase();
  if (gstin && !GSTIN_RE.test(gstin)) e.gstin = "GSTIN must be 15 characters, e.g. 27ABCDE1234F1Z5.";
  const cd = v.credit_days.trim();
  if (cd && (!/^\d+$/.test(cd) || Number(cd) > 365)) e.credit_days = "Credit days must be a whole number from 0 to 365.";
  return e;
}

/** Digits-only number for a wa.me link when the phone looks like an Indian mobile, else null. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10 && /^[6-9]/.test(d)) return `91${d}`;
  if (d.length === 12 && d.startsWith("91") && /^[6-9]/.test(d.slice(2))) return d;
  return null;
}

/** Change in unit cost against the previous purchase, in percent (null when not comparable). */
export function priceChangePercent(last: number, previous: number | null): number | null {
  if (previous === null || !(previous > 0)) return null;
  return Math.round(((last - previous) / previous) * 1000) / 10;
}
