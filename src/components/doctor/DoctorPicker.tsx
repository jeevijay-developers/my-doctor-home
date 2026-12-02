import { Check, UserRound } from "lucide-react";
import OptimizedImage from "@/components/shared/OptimizedImage";
import { formatDoctorName } from "@/lib/seo/doctorSeo";
import type { PublicPractitioner } from "@/lib/practitioners/types";
import { practitionerFee } from "@/lib/practitioners/fee";
import { dsCn } from "./ui/dsCn";
import NextAvailableChip from "./NextAvailableChip";
import type { NextByDoctor } from "@/hooks/useNextAvailableByDoctor";
import { radioKeyDown } from "./ui/radioKeyDown";

type Props = {
  doctors: PublicPractitioner[];
  value: string | null;
  onChange: (id: string) => void;
  /** The clinic's consultation fee, shown for a doctor without one of their own. */
  clinicFee: unknown;
  /** Each doctor's next free slot; a doctor without one shows no chip. */
  nextAvailable?: NextByDoctor;
  now?: Date;
};

/**
 * The booking widget's "Doctor" step: a list of compact radio rows, one per bookable doctor.
 * A single column reads the same for 1 or 10 doctors (no odd-count gaps, no uneven heights):
 * photo, name, specialty and fee on the left, the next free slot on the right (it drops under
 * the text on narrow screens), and a radio mark showing the choice.
 */
const DoctorPicker = ({ doctors, value, onChange, clinicFee, nextAvailable, now }: Props) => (
  <div role="radiogroup" aria-label="Doctor" onKeyDown={radioKeyDown} className="flex flex-col gap-3">
    {doctors.map((d, i) => {
      const on = d.id === value;
      const name = formatDoctorName(d.display_name);
      const next = nextAvailable?.[d.id];
      return (
        <button
          key={d.id}
          type="button"
          role="radio"
          aria-checked={on}
          tabIndex={on || (!value && i === 0) ? 0 : -1}
          onClick={() => onChange(d.id)}
          className={dsCn(
            "flex min-h-[5.5rem] w-full items-center gap-4 rounded-ds-md border p-4 text-left transition-[border-color,box-shadow,background-color] duration-ds-1",
            on
              ? "border-ds-accent bg-ds-accent-soft/60 shadow-[0_0_0_3px_rgb(var(--ds-accent)/0.12)]"
              : "border-ds-line bg-ds-surface hover:border-ds-ink/30",
          )}
        >
          {d.photo_url ? (
            <OptimizedImage src={d.photo_url} alt="" width={128} height={128} decoding="async" className="h-16 w-16 shrink-0 rounded-full bg-ds-paper-2 object-cover object-top ring-2 ring-ds-surface" />
          ) : (
            <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-ds-paper-2 text-ds-ink-2">
              <UserRound className="h-7 w-7" strokeWidth={1.75} />
            </span>
          )}

          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span className="min-w-0">
              <span className="block break-words font-ds-display text-[1.1875rem] font-medium leading-tight text-ds-ink">{name}</span>
              <span className="mt-0.5 block text-ds-body text-ds-ink-2">
                {d.specialization && <>{d.specialization}<span aria-hidden="true"> · </span></>}
                <span className="font-semibold text-ds-ink ds-tabular">₹{practitionerFee(d, clinicFee)}</span>
              </span>
            </span>
            {next && <NextAvailableChip slot={next} now={now} className="whitespace-nowrap" />}
          </span>

          <span
            aria-hidden="true"
            className={dsCn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-ds-1",
              on ? "border-ds-accent bg-ds-accent text-white" : "border-ds-line bg-ds-surface",
            )}
          >
            {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
          </span>
        </button>
      );
    })}
  </div>
);

export default DoctorPicker;
