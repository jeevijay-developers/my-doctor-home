// The patient schedule: a timetable built by fixed rules from the dose fields of a prescription (no AI, no
// network). Words come from patientScheduleText.ts. Numbers are copied, never reworded.
import type { MedicineItem, MedicineUnit } from "@/lib/prescriptionMedicines";
import { doseKind } from "@/lib/rx/medicineLine";
import { SCHEDULE_TEXT, fill, type ScheduleWords } from "./patientScheduleText";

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
export type ScheduleOther = { kind: "sos" | "stat" | "every_hours" | "taper" | "unscheduled"; label: string; items: ScheduleItem[] };
export type ScheduleView = { language: ScheduleLanguage; title: string; slots: ScheduleSlot[]; other: ScheduleOther[] };

/** Reads the doctor's choice from a prescription's `extra`; anything else is "no schedule". */
export function scheduleChoice(extra: unknown): ScheduleChoice | null {
  const v = (extra as Record<string, unknown> | null | undefined)?.[SCHEDULE_EXTRA_KEY];
  return v === "en" || v === "hi" || v === "both" ? v : null;
}

/** The languages to print for a choice, in print order. */
export const scheduleLanguages = (choice: ScheduleChoice): ScheduleLanguage[] => (choice === "both" ? ["en", "hi"] : [choice]);

const NAME_LIMIT = 36;

/** The medicine name as printed on the schedule: long product names are cut before the first number. */
function shortName(raw: string): string {
  const full = raw.trim().replace(/\s+/g, " ");
  if (full.length <= NAME_LIMIT) return full;
  const tokens = full.split(" ");
  const at = tokens.findIndex((t) => /^\d/.test(t));
  if (at <= 0) return full;
  const cut = tokens.slice(0, at).join(" ").trim();
  return cut.length >= 3 ? cut : full;
}

const daysText = (n: number, w: ScheduleWords): string => `${n} ${n === 1 ? w.day : w.days}`;

function amountText(n: number | undefined, unit: MedicineUnit | undefined, w: ScheduleWords): string {
  if (!n) return "";
  if (!unit || unit === "other") return fill(w.dose, { n });
  return `${n} ${w.units[unit][n > 1 ? 1 : 0]}`;
}

type Times = Pick<MedicineItem, "morning" | "afternoon" | "evening">;
const timesText = (t: Times, w: ScheduleWords): string =>
  [t.morning && w.morning, t.afternoon && w.afternoon, t.evening && w.night].filter(Boolean).join(w.listSeparator);

/** Builds the timetable for one language. Empty slots are left out. */
export function buildSchedule(medicines: MedicineItem[], language: ScheduleLanguage): ScheduleView {
  const w = SCHEDULE_TEXT[language];
  const slots: ScheduleSlot[] = [
    { key: "morning", label: w.morning, items: [] },
    { key: "afternoon", label: w.afternoon, items: [] },
    { key: "night", label: w.night, items: [] },
  ];
  const others: ScheduleOther[] = [
    { kind: "sos", label: w.sos, items: [] },
    { kind: "stat", label: w.stat, items: [] },
    { kind: "every_hours", label: w.everyHours, items: [] },
    { kind: "taper", label: w.taper, items: [] },
    // A plain line with no time ticked still belongs on the sheet, so no medicine is missing from it.
    { kind: "unscheduled", label: w.unscheduled, items: [] },
  ];

  for (const m of medicines) {
    const name = shortName(m.name ?? "");
    if (!name) continue;
    const kind = doseKind(m);
    const amount = amountText(m.dose_amount, m.unit, w);
    const note = (m.instruction ?? "").trim();
    const item: ScheduleItem = {
      name,
      amount,
      food: m.food === "before" ? w.beforeFood : w.afterFood,
      days: "",
      ...(note ? { note } : {}),
    };

    if (kind === "schedule") {
      if (m.durationDays > 0) item.days = daysText(m.durationDays, w);
      if (m.morning) slots[0].items.push(item);
      if (m.afternoon) slots[1].items.push(item);
      if (m.evening) slots[2].items.push(item);
      if (!m.morning && !m.afternoon && !m.evening) others[4].items.push(item);
      continue;
    }

    const group = others.find((o) => o.kind === kind);
    if (!group) continue;
    if (kind === "every_hours") {
      const n = m.every_hours as number;
      const gap = fill(n === 1 ? w.everyNHour : w.everyNHours, { n });
      item.amount = [amount, gap].filter(Boolean).join(w.listSeparator);
      if (m.durationDays > 0) item.days = daysText(m.durationDays, w);
    } else if (kind === "sos") {
      const max = m.max_per_day ? fill(w.maxPerDay, { n: m.max_per_day }) : "";
      item.amount = [amount, max].filter(Boolean).join(w.listSeparator);
    } else if (kind === "taper") {
      item.amount = (m.taper ?? [])
        .map((s) =>
          [amountText(s.dose_amount ?? m.dose_amount, m.unit, w), timesText(s, w), fill(w.forDays, { days: daysText(s.days, w) })]
            .filter(Boolean)
            .join(" "),
        )
        .join(` ${w.then} `);
    }
    group.items.push(item);
  }

  return {
    language,
    title: w.title,
    slots: slots.filter((s) => s.items.length > 0),
    other: others.filter((o) => o.items.length > 0),
  };
}

export type ScheduleLine = { language: ScheduleLanguage; text: string };
export type ScheduleGroupItem = { name: string; lines: ScheduleLine[]; note?: string };
export type ScheduleGroup = { key: string; labels: { language: ScheduleLanguage; label: string }[]; items: ScheduleGroupItem[] };
/** One timetable for every chosen language: each medicine appears ONCE, with a line per language under its name. */
export type ScheduleGroupsView = { titles: { language: ScheduleLanguage; title: string }[]; groups: ScheduleGroup[] };

const lineText = (i: ScheduleItem) => [i.amount, i.food, i.days].filter((s) => s && s.trim() !== "").join(" \u00b7 ");

/**
 * The timetable for a choice as a single set of groups. The languages are built from the same medicines in the
 * same order, so their groups and items line up by position. Null when there is nothing to show.
 */
export function buildScheduleGroups(medicines: MedicineItem[], choice: ScheduleChoice | null): ScheduleGroupsView | null {
  if (!choice) return null;
  const views = scheduleLanguages(choice).map((l) => buildSchedule(medicines, l));
  const first = views[0];
  const groupsOf = (v: ScheduleView): { key: string; label: string; items: ScheduleItem[] }[] => [
    ...v.slots.map((x) => ({ key: x.key, label: x.label, items: x.items })),
    ...v.other.map((x) => ({ key: x.kind, label: x.label, items: x.items })),
  ];
  const lists = views.map(groupsOf);
  if (lists[0].length === 0) return null;
  const groups = lists[0].map((g, gi): ScheduleGroup => ({
    key: g.key,
    labels: views.map((v, vi) => ({ language: v.language, label: lists[vi][gi].label })),
    items: g.items.map((it, ii): ScheduleGroupItem => {
      const note = it.note;
      return {
        name: it.name,
        lines: views.map((v, vi) => ({ language: v.language, text: lineText(lists[vi][gi].items[ii]) })).filter((l) => l.text !== ""),
        ...(note ? { note } : {}),
      };
    }),
  }));
  return { titles: views.map((v) => ({ language: v.language, title: v.title })), groups };
}
