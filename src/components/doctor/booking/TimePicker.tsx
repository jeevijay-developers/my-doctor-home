import { formatField, parseSlot } from "@/lib/doctorSite/timeColumns";
import { radioKeyDown } from "../ui/radioKeyDown";

type Props = {
  id?: string;
  /** The FREE slots only ("HH:MM", 24-hour). */
  slots: string[];
  /** Times that are inside the clinic's hours but already taken: shown greyed out with the reason. */
  unavailable?: string[];
  value: string;
  onChange: (slot: string) => void;
  disabled?: boolean;
  /** Shown instead of the times when there are none to show (no date yet, or a full day). */
  emptyLabel?: string;
};

const PARTS = [
  { key: "morning", label: "Morning", match: (h: number) => h < 12 },
  { key: "afternoon", label: "Afternoon", match: (h: number) => h >= 12 && h < 17 },
  { key: "evening", label: "Evening", match: (h: number) => h >= 17 },
] as const;

const chipClass = (selected: boolean) =>
  `flex h-11 min-w-0 items-center justify-center rounded-ds-sm border px-2 text-ds-small ds-tabular transition-colors duration-ds-1 disabled:cursor-not-allowed ${
    selected
      ? "border-ds-accent bg-ds-accent font-semibold text-white"
      : "border-ds-line bg-ds-surface text-ds-ink hover:border-ds-ink/40 disabled:border-ds-line/60 disabled:bg-transparent disabled:text-ds-ink-3 disabled:line-through disabled:opacity-60 disabled:hover:border-ds-line/60"
  }`;

/**
 * The day's times as visible chips grouped by part of the day (Morning, Afternoon, Evening), so a
 * patient sees every choice at once instead of opening a dropdown. Free times can be chosen; times
 * already taken stay in the list, struck through and announced as "booked". One radio group: the
 * arrow keys move between free times.
 */
const TimePicker = ({ id, slots, unavailable = [], value, onChange, disabled, emptyLabel = "No times available" }: Props) => {
  const free = new Set(slots);
  const all = [...new Set([...slots, ...unavailable])].sort();
  const tabStop = free.has(value) ? value : [...slots].sort()[0];

  if (all.length === 0) {
    return (
      <p id={id} className="flex min-h-12 items-center rounded-ds-sm border border-dashed border-ds-line px-4 py-3 text-ds-body text-ds-ink-2">
        {emptyLabel}
      </p>
    );
  }

  return (
    <div id={id} role="radiogroup" aria-label="Time slot" onKeyDown={radioKeyDown} className="space-y-4">
      {PARTS.map((part) => {
        const times = all.filter((t) => part.match(parseSlot(t).hour24));
        if (times.length === 0) return null;
        return (
          <div key={part.key}>
            <p className="mb-2 text-ds-label font-medium uppercase tracking-[0.08em] text-ds-ink-3">{part.label}</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {times.map((time) => {
                const isFree = free.has(time);
                const selected = isFree && time === value;
                return (
                  <button
                    key={time}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={isFree ? formatField(time) : `${formatField(time)}, booked`}
                    tabIndex={isFree && time === tabStop ? 0 : -1}
                    disabled={disabled || !isFree}
                    onClick={() => onChange(time)}
                    className={chipClass(selected)}
                  >
                    {formatField(time)}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {unavailable.length > 0 && <p className="text-ds-label text-ds-ink-3">Struck-through times are already booked.</p>}
    </div>
  );
};

export default TimePicker;
