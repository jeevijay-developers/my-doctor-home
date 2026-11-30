export interface HoursRow {
  day_of_week: number;
  is_open: boolean;
  start_time: string | null;
  end_time: string | null;
  start_time_2: string | null;
  end_time_2: string | null;
}

export type HoursSessions = Pick<HoursRow, "start_time" | "end_time" | "start_time_2" | "end_time_2">;

export const HOURS_PRESETS: { id: string; label: string; sessions: HoursSessions }[] = [
  { id: "9-5", label: "9:00 AM - 5:00 PM", sessions: { start_time: "09:00", end_time: "17:00", start_time_2: null, end_time_2: null } },
  { id: "9-1-5-9", label: "9:00 AM - 1:00 PM and 5:00 PM - 9:00 PM", sessions: { start_time: "09:00", end_time: "13:00", start_time_2: "17:00", end_time_2: "21:00" } },
  { id: "10-2-6-9", label: "10:00 AM - 2:00 PM and 6:00 PM - 9:00 PM", sessions: { start_time: "10:00", end_time: "14:00", start_time_2: "18:00", end_time_2: "21:00" } },
];

export const WEEKDAYS = [1, 2, 3, 4, 5];
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);

export function applySessions<T extends HoursRow>(rows: T[], days: number[], sessions: HoursSessions): T[] {
  return rows.map((r) => (days.includes(r.day_of_week) ? { ...r, is_open: true, ...sessions } : r));
}

export function copyDayHours<T extends HoursRow>(rows: T[], fromDay: number, toDays: number[]): T[] {
  const src = rows.find((r) => r.day_of_week === fromDay);
  if (!src) return rows;
  return rows.map((r) =>
    toDays.includes(r.day_of_week) && r.day_of_week !== fromDay
      ? {
          ...r,
          is_open: src.is_open,
          start_time: src.start_time,
          end_time: src.end_time,
          start_time_2: src.start_time_2,
          end_time_2: src.end_time_2,
        }
      : r,
  );
}

export function closeAllDays<T extends HoursRow>(rows: T[]): T[] {
  return rows.map((r) => ({ ...r, is_open: false }));
}

// An open day needs a morning session that ends after it starts; an evening session is optional,
// but if given must be complete, end after it starts and begin no earlier than the morning ends.
export function hoursRowError(r: HoursRow): string | null {
  if (!r.is_open) return null;
  const s1 = hhmm(r.start_time), e1 = hhmm(r.end_time), s2 = hhmm(r.start_time_2), e2 = hhmm(r.end_time_2);
  if (!s1 || !e1 || e1 <= s1) return "set a morning start and an end time after it.";
  if (s2 || e2) {
    if (!s2 || !e2 || e2 <= s2) return "set both evening times, with the end after the start.";
    if (s2 < e1) return "the evening session must start after the morning session ends.";
  }
  return null;
}
