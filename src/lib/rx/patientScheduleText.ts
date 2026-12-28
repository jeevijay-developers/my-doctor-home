// Every word printed on the patient schedule, in one place, for English and Hindi.
// Numbers stay Latin digits and medicine names stay as written; only the words around them live here.
//
// NOTE: a native Hindi speaker MUST review the "hi" table before this is released to patients.
import type { ScheduleLanguage } from "./patientSchedule";

type UnitWords = [one: string, many: string];

export type ScheduleWords = {
  title: string;
  morning: string;
  afternoon: string;
  night: string;
  sos: string;
  stat: string;
  everyHours: string;
  taper: string;
  /** A medicine whose times of day were not given. */
  unscheduled: string;
  afterFood: string;
  beforeFood: string;
  day: string;
  days: string;
  /** "Dose 2" for a line whose unit is not named. {n} is replaced by the number. */
  dose: string;
  /** "max 4 a day". */
  maxPerDay: string;
  /** "every 6 hours" (also used for 1: "every 1 hours" would read badly, so hour has its own word). */
  everyNHours: string;
  everyNHour: string;
  /** Joins taper steps. */
  then: string;
  /** Joins the times of one taper step, e.g. "Morning, Night". */
  listSeparator: string;
  /** "for 5 days" inside a taper step. {days} is the days text. */
  forDays: string;
  units: Record<"tablet" | "capsule" | "ml" | "drops" | "puffs" | "units" | "g", UnitWords>;
};

export const SCHEDULE_TEXT: Record<ScheduleLanguage, ScheduleWords> = {
  en: {
    title: "Patient schedule",
    morning: "Morning",
    afternoon: "Afternoon",
    night: "Night",
    sos: "When needed",
    stat: "One time, now",
    everyHours: "At regular gaps",
    taper: "Reducing course",
    unscheduled: "Timing not given. Ask your doctor",
    afterFood: "After food",
    beforeFood: "Before food",
    day: "day",
    days: "days",
    dose: "Dose {n}",
    maxPerDay: "max {n} a day",
    everyNHours: "every {n} hours",
    everyNHour: "every {n} hour",
    then: "then",
    listSeparator: ", ",
    forDays: "for {days}",
    units: {
      tablet: ["tablet", "tablets"],
      capsule: ["capsule", "capsules"],
      ml: ["ml", "ml"],
      drops: ["drop", "drops"],
      puffs: ["puff", "puffs"],
      units: ["unit", "units"],
      g: ["g", "g"],
    },
  },
  hi: {
    title: "मरीज़ के लिए समय-सारणी",
    morning: "सुबह",
    afternoon: "दोपहर",
    night: "रात",
    sos: "ज़रूरत पड़ने पर",
    stat: "अभी एक बार",
    everyHours: "नियमित अंतराल पर",
    taper: "धीरे-धीरे कम करने का क्रम",
    unscheduled: "समय नहीं लिखा है, डॉक्टर से पूछें",
    afterFood: "खाने के बाद",
    beforeFood: "खाने से पहले",
    day: "दिन",
    days: "दिन",
    dose: "खुराक {n}",
    maxPerDay: "दिन में ज़्यादा से ज़्यादा {n} बार",
    everyNHours: "हर {n} घंटे",
    everyNHour: "हर {n} घंटे",
    then: "फिर",
    listSeparator: ", ",
    forDays: "{days} तक",
    units: {
      tablet: ["गोली", "गोलियाँ"],
      capsule: ["कैप्सूल", "कैप्सूल"],
      ml: ["मिली", "मिली"],
      drops: ["बूंद", "बूंदें"],
      puffs: ["पफ", "पफ"],
      units: ["यूनिट", "यूनिट"],
      g: ["ग्राम", "ग्राम"],
    },
  },
};

/** Replaces `{name}` placeholders in a word-table phrase. */
export const fill = (phrase: string, values: Record<string, string | number>): string =>
  phrase.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
