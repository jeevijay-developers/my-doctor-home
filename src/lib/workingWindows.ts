import { format } from "date-fns";

/**
 * Shared by the admin "Add Appointment" time field and the public booking widget's time
 * field, so a doctor's working hours are shown and enforced identically on both.
 */

// "14:30" or "14:30:00" (24-hour) -> "2:30 PM", for showing a doctor's working hours in 12-hour form.
export const formatTime12 = (t: string) => format(new Date(`1970-01-01T${t}`), "h:mm a");

/** e.g. [["10:00:00","12:00:00"],["15:00:00","16:00:00"]] -> "10:00 AM - 12:00 PM and 3:00 PM - 4:00 PM". */
export const formatWorkingWindows = (windows: [string, string][]) =>
  windows.map(([s, e]) => `${formatTime12(s)} - ${formatTime12(e)}`).join(" and ");

/** `time` is "HH:mm"; window bounds may come from the DB as "HH:mm" or "HH:mm:ss". Inclusive of both ends. */
export const withinWorkingWindows = (time: string, windows: [string, string][]) =>
  windows.some(([s, e]) => time >= s.slice(0, 5) && time <= e.slice(0, 5));
