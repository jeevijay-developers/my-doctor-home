// Follow-ups due: the read behind the Prescriptions panel and the plain reminder text.
// The RPC is cast because the generated types lag new functions.
import { supabase } from "@/integrations/supabase/client";
import { buildWhatsAppUrl, whatsappNumber } from "@/lib/prescriptionShare";

export type FollowupRow = {
  prescription_id: string;
  patient_id: string;
  patient_name: string;
  phone: string | null;
  /** yyyy-MM-dd */
  follow_up_date: string;
  follow_up_instructions: string;
  practitioner_id: string | null;
  rx_date: string;
  already_booked: boolean;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function parseFollowupRow(r: unknown): FollowupRow | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (typeof o.prescription_id !== "string" || typeof o.patient_id !== "string" || typeof o.follow_up_date !== "string") return null;
  return {
    prescription_id: o.prescription_id,
    patient_id: o.patient_id,
    patient_name: str(o.patient_name),
    phone: typeof o.phone === "string" && o.phone.trim() ? o.phone : null,
    follow_up_date: o.follow_up_date,
    follow_up_instructions: str(o.follow_up_instructions),
    practitioner_id: typeof o.practitioner_id === "string" ? o.practitioner_id : null,
    rx_date: str(o.rx_date),
    already_booked: o.already_booked === true,
  };
}

const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** The most rows the database returns for one read. */
export const FOLLOWUP_LIMIT = 500;

export type FollowupsAnswer = { rows: FollowupRow[]; truncated: boolean };

type Rpc = (fn: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;

async function readRange(from: string, to: string, practitionerId: string | null): Promise<FollowupRow[]> {
  const { data, error } = await (supabase as unknown as { rpc: Rpc })
    .rpc("get_followups_due", { _from: from, _to: to, _practitioner_id: practitionerId ?? null, _limit: FOLLOWUP_LIMIT });
  if (error) throw new Error("Could not load follow-ups");
  if (!Array.isArray(data)) throw new Error("Unexpected follow-ups answer");
  return data.map(parseFollowupRow).filter((r): r is FollowupRow => r !== null);
}

/**
 * Overdue (from .. yesterday) and upcoming (today .. to) are read separately, so a long overdue
 * list can never push the follow-ups due today and next out of the answer.
 * `truncated` says a part hit the row limit. Throws when a read fails, so the panel can say so
 * instead of showing "nothing due".
 */
export async function fetchFollowupsDue(
  args: { from: string; to: string; today: string; practitionerId: string | null },
): Promise<FollowupsAnswer> {
  const yesterday = addDays(args.today, -1);
  const [overdue, upcoming] = await Promise.all([
    args.from <= yesterday ? readRange(args.from, yesterday, args.practitionerId) : Promise.resolve([]),
    readRange(args.today > args.from ? args.today : args.from, args.to, args.practitionerId),
  ]);
  // The database keeps one row per patient (the newest prescription with a follow-up in the window).
  // Two reads must give the same answer: keep the newest rx_date per patient, upcoming on a tie.
  const best = new Map<string, FollowupRow>();
  for (const r of [...overdue, ...upcoming]) {
    const cur = best.get(r.patient_id);
    if (!cur || r.rx_date >= cur.rx_date) best.set(r.patient_id, r);
  }
  const rows = [...best.values()].sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date));
  return { rows, truncated: overdue.length >= FOLLOWUP_LIMIT || upcoming.length >= FOLLOWUP_LIMIT };
}

/** Overdue 14 days back, and `ahead` days forward (7 or 30), from an IST day key. */
export function followupWindow(today: string, ahead: 7 | 30): { from: string; to: string } {
  return { from: addDays(today, -14), to: addDays(today, ahead) };
}

/** "30/12/2026" from yyyy-MM-dd (anything else comes back unchanged). */
export function formatDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** The reminder text. Deliberately no diagnosis, medicine or instruction: it is a plain chat message. */
export function followupMessage(o: { patientName: string; doctorName: string; clinicName: string; date: string }): string {
  const name = o.patientName.trim() || "there";
  const clinic = o.clinicName.trim() || "our clinic";
  const doctor = o.doctorName.trim() || "the doctor";
  return `Hello ${name}, this is a reminder from ${clinic}: your follow-up visit with ${doctor} is due on ${formatDdMmYyyy(o.date)}. Please book a slot or reply to this message.`;
}

/** Prefilled wa.me chat for a click, or null when the patient has no usable WhatsApp number. */
export function followupWhatsAppUrl(phone: string | null | undefined, text: string): string | null {
  return whatsappNumber(phone) ? buildWhatsAppUrl(phone, text) : null;
}
