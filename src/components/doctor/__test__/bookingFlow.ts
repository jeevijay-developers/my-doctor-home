import { fireEvent, screen } from "@testing-library/react";
import { formatField } from "@/lib/doctorSite/timeColumns";

/** The date field ("Tue, 24 Nov 2026") that opens the calendar. */
export const dateField = () => screen.getByRole("button", { name: /^[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4}$/ });

/** The native time-slot field. Its value is "HH:mm" (24-hour), same as what the API receives. */
export const timeField = () => screen.getByLabelText(/^time slot$/i) as HTMLInputElement;

/** The time field's current value, formatted like the old chip label ("09:00 AM"). */
export const timeLabel = () => (timeField().value ? formatField(timeField().value) : "");

/** Type a specific time into the field, given as a 12-hour label ("11:30 AM") the way a patient reads it. */
export const setTimeLabel = (label: string) => {
  const m = label.match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
  if (!m) throw new Error(`Bad time label: ${label}`);
  let hour = Number(m[1]) % 12;
  if (m[3] === "PM") hour += 12;
  fireEvent.change(timeField(), { target: { value: `${String(hour).padStart(2, "0")}:${m[2]}` } });
};

/** Choose tomorrow in the calendar (always has a full, future day of slots). */
export const pickTomorrow = async () => {
  const tomorrow = new Date(Date.now() + 86_400_000);
  await screen.findByRole("heading", { name: "Select Date" });
  fireEvent.click(await screen.findByRole("button", { name: /^[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4}$/ }));
  const find = () =>
    [...document.querySelectorAll<HTMLButtonElement>('button[name="day"]')].find(
      (b) => b.textContent === String(tomorrow.getDate()) && !b.disabled,
    );
  let day = find();
  if (!day) {
    fireEvent.click(screen.getByRole("button", { name: "Go to next month" }));
    day = find();
  }
  fireEvent.click(day!);
};

/** Tap Continue on the "When" screen (its label names the time that will be booked). */
export const continueWithTime = () => fireEvent.click(screen.getByRole("button", { name: /^Continue · / }));
