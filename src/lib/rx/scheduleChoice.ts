// The doctor's patient-schedule choice as the forms use it: labels, and the choice remembered in this browser.
import type { ScheduleChoice } from "@/lib/rx/patientSchedule";

export const SCHEDULE_CHOICE_LABELS: Record<ScheduleChoice, string> = { en: "English", hi: "Hindi", both: "English + Hindi" };

/** localStorage key of the last choice. "off" is stored too, so a deliberate Off is remembered as well. */
export const SCHEDULE_STORAGE_KEY = "rx.schedule.choice";

/** The remembered choice, or null when none was ever picked or the last pick was Off. Never throws (SSR, blocked storage). */
export function readRememberedSchedule(): ScheduleChoice | null {
  try {
    const v = typeof window === "undefined" ? null : window.localStorage.getItem(SCHEDULE_STORAGE_KEY);
    return v === "en" || v === "hi" || v === "both" ? v : null;
  } catch {
    return null;
  }
}

export function rememberSchedule(choice: ScheduleChoice | null): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(SCHEDULE_STORAGE_KEY, choice ?? "off");
  } catch {
    /* storage unavailable: the choice just is not remembered */
  }
}
