// Typed wrapper around the three Module 5 RPCs (dispense_prescription, create_otc_sale,
// return_sale_line) in supabase/migrations/20261203130000_pharmacy_05_dispensing_sales.sql.
// They are not in the generated types.ts yet, so the RPC names are cast (same pattern as
// import_patients in PatientImportDialog).
import { supabase } from "@/integrations/supabase/client";

export type PaymentMethod = "cash" | "upi" | "card" | "online";

export interface PharmacySaleLineInput {
  itemId: string;
  qty: number;
  /** What the prescription asked for (name + strength), kept on the sale line when it differs from the item sold. */
  prescribedName?: string;
}

type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;
const callRpc: UntypedRpc = (fn, args) => (supabase as unknown as { rpc: UntypedRpc }).rpc(fn, args);

function toRpcLines(lines: PharmacySaleLineInput[]) {
  return lines.map((l) => (l.prescribedName ? { item_id: l.itemId, qty: l.qty, prescribed_name: l.prescribedName } : { item_id: l.itemId, qty: l.qty }));
}

export interface DispenseOptions {
  /** null = pay later. */
  paymentMethod?: PaymentMethod | null;
  paymentReference?: string | null;
  /** Dispense a medicine that was already fully dispensed (the database refuses otherwise). */
  confirmRepeat?: boolean;
}

export async function dispensePrescription(
  prescriptionId: string,
  lines: PharmacySaleLineInput[],
  opts: DispenseOptions = {},
): Promise<string> {
  // Optional values go as explicit nulls: JSON drops `undefined`, and PostgREST finds a function by argument names.
  const { data, error } = await callRpc("dispense_prescription", {
    _prescription_id: prescriptionId,
    _lines: toRpcLines(lines),
    _payment_method: opts.paymentMethod ?? null,
    _payment_reference: opts.paymentMethod ? (opts.paymentReference?.trim() || null) : null,
    _confirm_repeat: opts.confirmRepeat === true,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function createOtcSale(
  patientId: string | null,
  lines: PharmacySaleLineInput[],
  paymentMethod: PaymentMethod | null,
  paymentReference: string | null,
): Promise<string> {
  const { data, error } = await callRpc("create_otc_sale", {
    _patient_id: patientId,
    _lines: toRpcLines(lines),
    _payment_method: paymentMethod,
    _payment_reference: paymentReference,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function returnSaleLine(saleLineId: string, qty: number, reason: string): Promise<void> {
  const { error } = await callRpc("return_sale_line", {
    _sale_line_id: saleLineId,
    _qty: qty,
    _reason: reason,
  });
  if (error) throw new Error(error.message);
}

const MESSAGES: Record<string, string> = {
  FORBIDDEN: "You do not have permission to dispense or sell medicines.",
  EMPTY_SALE: "Add at least one medicine first.",
  TOO_MANY_LINES: "A sale can have at most 100 lines.",
  NOT_FOUND: "That record was not found for this clinic.",
  ITEM_NOT_FOUND: "One of the medicines is not in your catalog (or is inactive).",
  INVALID_QTY: "Each quantity must be greater than zero.",
  INVALID_LINE: "One of the lines is not valid.",
  INSUFFICIENT_STOCK: "Not enough stock (non-expired) to cover this quantity.",
  GST_RATE_NOT_SET: "A medicine in this sale has no GST rate set. Set it in the catalog first.",
  PAYMENT_METHOD_INVALID: "Choose a valid payment method.",
  ALREADY_DISPENSED: "A medicine on this prescription was already dispensed in full. Tick \"Dispense again\" if you really want to give it again.",
  PATIENT_REQUIRED: "This prescription is not linked to a patient record, which a dispensary sale needs. Link the patient first.",
  PATIENT_NOT_IN_CLINIC: "The patient on this prescription is not in this clinic.",
  REASON_REQUIRED: "A reason is required for a return.",
  RETURN_EXCEEDS_SOLD: "You cannot return more than was sold.",
};

/** Plain-language text for an error thrown by the wrappers above. */
export function dispensingErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) return "Something went wrong. Please try again.";
  const code = Object.keys(MESSAGES).find((c) => err.message.includes(c));
  return code ? MESSAGES[code] : err.message;
}
