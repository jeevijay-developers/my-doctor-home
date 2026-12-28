// The patient schedule: a timetable built by fixed rules from the dose fields of a prescription (no AI, no
// network). Words come from patientScheduleText.ts. Numbers are copied, never reworded.
import type { MedicineItem } from "@/lib/prescriptionMedicines";

export type ScheduleLanguage = "en" | "hi";
/** What the doctor chose on the prescription (`extra.sys_schedule`); absent means no schedule. */
export type ScheduleChoice = "en" | "hi" | "both";
export const SCHEDULE_EXTRA_KEY = "sys_schedule";

export type ScheduleItem = {
  /** Short medicine name (long product names are cut before the first number). */
  name: string;
  /** What to take each time, e.g. "1 tablet" ("" when the line gives no amount). */
  amount: string;
  /** "After food" / "Before food" in the language. */
  food: string;
  /** "5 days" in the language ("" when not given, e.g. SOS or a one-time dose). */
  days: string;
  /** The doctor's own instruction, copied verbatim and never translated. */
  note?: string;
};

export type ScheduleSlot = { key: "morning" | "afternoon" | "night"; label: string; items: ScheduleItem[] };
export type ScheduleOther = { kind: "sos" | "stat" | "every_hours" | "taper"; label: string; items: ScheduleItem[] };
export type ScheduleView = { language: ScheduleLanguage; title: string; slots: ScheduleSlot[]; other: ScheduleOther[] };

/** Reads the doctor's choice from a prescription's `extra`; anything else is "no schedule". */
export function scheduleChoice(extra: unknown): ScheduleChoice | null {
  const v = (extra as Record<string, unknown> | null | undefined)?.[SCHEDULE_EXTRA_KEY];
  return v === "en" || v === "hi" || v === "both" ? v : null;
}

/** The languages to print for a choice, in print order. */
export const scheduleLanguages = (choice: ScheduleChoice): ScheduleLanguage[] => (choice === "both" ? ["en", "hi"] : [choice]);

/** Builds the timetable for one language. Empty slots are left out. (Implemented by SCHED-01.) */
export function buildSchedule(_medicines: MedicineItem[], language: ScheduleLanguage): ScheduleView {
  return { language, title: "", slots: [], other: [] };
}
