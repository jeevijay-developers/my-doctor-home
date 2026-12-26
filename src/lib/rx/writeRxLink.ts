import { useErxAccess } from "@/hooks/useErxAccess";
import { useProfile } from "@/hooks/useProfile";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/**
 * Link that opens the prefilled New prescription form. Only valid uuids are
 * carried; anything else is dropped. An appointment link wins over a patient link.
 * Returns null when there is nothing valid to link to.
 */
export function writeRxUrl(opts: { appointmentId?: string | null; patientId?: string | null; consult?: string | null }): string | null {
  const params = new URLSearchParams({ new: "1" });
  if (isUuid(opts.appointmentId)) params.set("appointment", opts.appointmentId);
  else if (isUuid(opts.patientId)) params.set("patient", opts.patientId);
  else return null;
  if (opts.consult === "video") params.set("consult", "video");
  return `/admin/prescriptions?${params.toString()}`;
}

/** `consult` value for an appointment_type: online appointments are video consults. */
export const consultFor = (appointmentType: string | null | undefined): "video" | undefined =>
  appointmentType === "online" ? "video" : undefined;

/** The "Write prescription" button shows only when smart prescribing is on and the user can create prescriptions. */
export function useCanWriteRx(): boolean {
  const { enabled } = useErxAccess();
  const { can } = useProfile();
  return enabled && can("prescriptions.create");
}
