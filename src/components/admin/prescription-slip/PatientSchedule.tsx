import { useMemo } from "react";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { buildScheduleGroups, type ScheduleChoice } from "@/lib/rx/patientSchedule";

type Props = { medicines: MedicineItem[]; choice: ScheduleChoice | null; accent: string };

/**
 * The fixed patient timetable under the medicines: ONE box whatever the languages, each medicine named once with a
 * line per language below it. Renders nothing when there is no choice or nothing to show.
 */
const PatientSchedule = ({ medicines, choice, accent }: Props) => {
  const view = useMemo(() => buildScheduleGroups(medicines, choice), [medicines, choice]);
  if (!view) return null;
  const hi = (language: string) => (language === "hi" ? "hi" : "en");
  return (
    <div
      className="mt-5 rounded-lg border p-3 space-y-2"
      style={{ borderColor: `${accent}55`, backgroundColor: `${accent}0d` }}
      data-patient-schedule
    >
      <p data-prescription-slip-row className="text-[12px] font-bold tracking-wide" style={{ color: accent }}>
        {view.titles.map((t, i) => (
          <span key={t.language} lang={hi(t.language)} className={i === 0 ? "uppercase" : ""}>
            {i > 0 ? " \u00b7 " : ""}{t.title}
          </span>
        ))}
      </p>
      {view.groups.map((g) => (
        <div key={g.key} data-prescription-slip-row>
          <p className="text-[12px] font-semibold" style={{ color: accent }}>
            {g.labels.map((l, i) => (
              <span key={l.language} lang={hi(l.language)}>{i > 0 ? " / " : ""}{l.label}</span>
            ))}
          </p>
          <ul className="mt-0.5 space-y-1">
            {g.items.map((it, n) => (
              <li key={n} className="text-[12px] text-gray-900 break-words">
                <span className="font-semibold">{it.name}</span>
                {it.lines.map((l) => (
                  <span key={l.language} lang={hi(l.language)} className="block text-[11.5px] text-gray-700 pl-3">{l.text}</span>
                ))}
                {it.note ? <span className="block text-[10.5px] text-gray-500 pl-3">{it.note}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

export default PatientSchedule;
