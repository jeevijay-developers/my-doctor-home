import { describe, expect, it } from "vitest";
import { ALL_DAYS, HOURS_PRESETS, WEEKDAYS, applySessions, closeAllDays, copyDayHours, hoursRowError, type HoursRow } from "./workingHoursTools";

const week = (): HoursRow[] => ALL_DAYS.map((d) => ({ day_of_week: d, is_open: false, start_time: null, end_time: null, start_time_2: null, end_time_2: null }));

describe("working hours tools", () => {
  it("applies a preset to chosen days only and opens them", () => {
    const r = applySessions(week(), WEEKDAYS, HOURS_PRESETS[1].sessions);
    expect(r[1]).toMatchObject({ is_open: true, start_time: "09:00", end_time: "13:00", start_time_2: "17:00", end_time_2: "21:00" });
    expect(r[0].is_open).toBe(false);
    expect(r[6].is_open).toBe(false);
  });
  it("copies one day's hours, including closed", () => {
    const base = applySessions(week(), [1], HOURS_PRESETS[0].sessions);
    const r = copyDayHours(base, 1, [2, 3]);
    expect(r[2]).toMatchObject({ is_open: true, start_time: "09:00", end_time: "17:00" });
    const closed = copyDayHours(r, 0, [2]);
    expect(closed[2].is_open).toBe(false);
  });
  it("marks all closed", () => {
    expect(closeAllDays(applySessions(week(), ALL_DAYS, HOURS_PRESETS[0].sessions)).every((r) => !r.is_open)).toBe(true);
  });
  it("validates sessions", () => {
    const open = { ...week()[1], is_open: true };
    expect(hoursRowError(week()[1])).toBeNull();
    expect(hoursRowError(open)).toMatch(/morning/);
    expect(hoursRowError({ ...open, start_time: "09:00", end_time: "08:00" })).toMatch(/morning/);
    expect(hoursRowError({ ...open, start_time: "09:00", end_time: "13:00", start_time_2: "12:00", end_time_2: "18:00" })).toMatch(/after the morning/);
    expect(hoursRowError({ ...open, start_time: "09:00", end_time: "13:00", start_time_2: "17:00" })).toMatch(/evening/);
    expect(hoursRowError({ ...open, start_time: "09:00:00", end_time: "13:00:00", start_time_2: "17:00:00", end_time_2: "21:00:00" })).toBeNull();
  });
});
