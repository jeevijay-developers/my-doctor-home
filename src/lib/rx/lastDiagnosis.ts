import type { PreviousRx } from "./previous";

/** How old the patient's last prescription may be for its diagnosis to be offered again. */
export const LAST_DIAGNOSIS_MAX_DAYS = 90;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayNumber = (iso: string): number | null => {
  const m = iso.match(DAY);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : null;
};

/** "dd/mm/yyyy" from yyyy-MM-dd. */
export const ddmmyyyy = (iso: string): string => {
  const m = iso.match(DAY);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

/**
 * The diagnosis worth offering as a one-tap "Last time": the patient's most recent prescription (newest first),
 * only when it has a diagnosis and is at most `maxDays` old by IST calendar days (`todayKey` = yyyy-MM-dd in IST).
 * Never applied automatically: the doctor taps it.
 */
export function lastDiagnosisOffer(
  list: readonly PreviousRx[], todayKey: string, maxDays: number = LAST_DIAGNOSIS_MAX_DAYS,
): { diagnosis: string; date: string } | null {
  const last = list[0];
  if (!last) return null;
  const diagnosis = last.diagnosis.trim();
  const then = dayNumber(last.date);
  const now = dayNumber(todayKey);
  if (!diagnosis || then === null || now === null) return null;
  const age = now - then;
  return age >= 0 && age <= maxDays ? { diagnosis, date: last.date } : null;
}
