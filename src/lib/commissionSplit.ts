// Pure helper module for server-authoritative service pricing.
// Doctylia takes no commission on patient payments: the doctor receives the full amount.
// Keep in sync with supabase/functions/_shared/commissionSplit.ts.

export interface ServiceRecordForPricing {
  id: string;
  name?: string;
  price?: number | string | null;
  type?: string | null;
  active?: boolean | null;
}

export interface ServerPriceResolutionInput {
  appointmentType: "clinic" | "online";
  consultationFee: number | string | null | undefined;
  onlineFee?: number | string | null | undefined;
  service?: ServiceRecordForPricing | null;
}

export type ServerPriceResolutionResult =
  | { ok: true; serverPrice: number; serverPaise: number }
  | { ok: false; error: "INVALID_SERVICE" | "SERVICE_TYPE_MISMATCH" | "INVALID_PRICE"; message: string };

/**
 * Resolves the authoritative price in INR for a booking on the server.
 * - If a service is provided, validates it is active and compatible with
 *   `appointmentType` (`service.type === appointmentType || service.type === "both"`).
 *   Uses `Number(service.price) > 0 ? Number(service.price) : Number(consultationFee)`.
 * - If no service is provided, uses `onlineFee` (if > 0) for `"online"` appointments,
 *   falling back to `consultationFee`.
 */
export function resolveAuthoritativePrice(
  input: ServerPriceResolutionInput,
): ServerPriceResolutionResult {
  const baseConsultationFee = Number(input.consultationFee ?? 0);
  const onlineFee = Number(input.onlineFee ?? 0);

  if (input.service !== undefined && input.service !== null) {
    if (input.service.active === false) {
      return {
        ok: false,
        error: "INVALID_SERVICE",
        message: "The selected service is no longer active.",
      };
    }
    const sType = input.service.type || "both";
    if (sType !== "both" && sType !== input.appointmentType) {
      return {
        ok: false,
        error: "SERVICE_TYPE_MISMATCH",
        message: `This service is not available for ${input.appointmentType} consultations.`,
      };
    }
    const sPrice = Number(input.service.price ?? 0);
    const resolved = sPrice > 0 ? sPrice : baseConsultationFee;
    const serverPaise = Math.round(resolved * 100);
    if (serverPaise <= 0) {
      return {
        ok: false,
        error: "INVALID_PRICE",
        message: "This service does not have a valid consultation fee configured.",
      };
    }
    return { ok: true, serverPrice: serverPaise / 100, serverPaise };
  }

  const resolved =
    input.appointmentType === "online" && onlineFee > 0
      ? onlineFee
      : baseConsultationFee;
  const serverPaise = Math.round(resolved * 100);
  if (serverPaise <= 0) {
    return {
      ok: false,
      error: "INVALID_PRICE",
      message: "Consultation fee is not configured for this doctor.",
    };
  }
  return { ok: true, serverPrice: serverPaise / 100, serverPaise };
}

/**
 * Checks whether the client-submitted booking amount matches the server-resolved
 * authoritative price in integer paise.
 */
export function isAmountMatchingServerPrice(
  clientAmountRupees: number,
  serverPriceRupees: number,
): boolean {
  if (!Number.isFinite(clientAmountRupees) || !Number.isFinite(serverPriceRupees)) {
    return false;
  }
  return Math.round(clientAmountRupees * 100) === Math.round(serverPriceRupees * 100);
}
