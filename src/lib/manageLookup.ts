// Rules for the patient's "My appointment" lookup (ManageAppointmentDialog). The database
// function find_my_appointments decides what each kind of lookup may see; this only shapes
// the request and tells the patient what happened.

/** One row of the short summary a phone-only lookup returns (masked name, no token or payment). */
export type ApptSummary = {
  patient_name: string | null;
  service_name: string;
  appointment_type: string;
  date: string;
  time_slot: string | null;
  status: string;
  practitioner_name: string | null;
};

export type LookupResponse =
  | { mode: "full"; appointment: Record<string, unknown> }
  | { mode: "list"; appointments: ApptSummary[] }
  | { mode: "none" | "needs_phone" | "empty" };

export const phoneDigits = (value: string) => value.replace(/\D/g, "");

/** A usable token is anything typed; a usable phone has the 10 digits of an Indian mobile number. */
export const hasToken = (token: string) => token.trim().length > 0;
export const hasPhone = (phone: string) => phoneDigits(phone).length >= 10;

/** At least one of the two is enough to search. */
export const canLookup = (token: string, phone: string) => hasToken(token) || hasPhone(phone);

/** What the patient is told when nothing matched, named after what they typed. */
export function notFoundMessage(token: string, phone: string): string {
  const t = hasToken(token);
  const p = hasPhone(phone);
  if (t && p) return "No appointment found with that token and phone number.";
  if (t) return "No appointment found with that token number.";
  return "No appointment found for that mobile number.";
}

/** Reads the function's answer defensively: anything unexpected is "none". */
export function parseLookupResponse(data: unknown): LookupResponse {
  const d = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  switch (d?.mode) {
    case "full":
      return d.appointment && typeof d.appointment === "object"
        ? { mode: "full", appointment: d.appointment as Record<string, unknown> }
        : { mode: "none" };
    case "list":
      return Array.isArray(d.appointments) && d.appointments.length > 0
        ? { mode: "list", appointments: d.appointments as ApptSummary[] }
        : { mode: "none" };
    case "needs_phone":
    case "empty":
      return { mode: d.mode };
    default:
      return { mode: "none" };
  }
}
