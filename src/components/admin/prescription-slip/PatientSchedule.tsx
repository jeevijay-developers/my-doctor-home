import { useMemo } from "react";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { buildSchedule, scheduleLanguages, type ScheduleChoice, type ScheduleItem } from "@/lib/rx/patientSchedule";

type Props = { medicines: MedicineItem[]; choice: ScheduleChoice | null; accent: string };

const itemText = (i: ScheduleItem) => [i.name, i.amount, i.food, i.days].filter((s) => s && s.trim() !== "").join(" · ");

const Items = ({ items }: { items: ScheduleItem[] }) => (
  <ul className="mt-0.5 space-y-0.5">
    {items.map((it, n) => (
      <li key={n} className="text-[12px] text-gray-900 break-words">
        {itemText(it)}
        {it.note ? <span className="block text-[10.5px] text-gray-500">{it.note}</span> : null}
      </li>
    ))}
  </ul>
);

/** The fixed patient timetable under the medicines. Renders nothing when there is no choice or nothing to show. */
const PatientSchedule = ({ medicines, choice, accent }: Props) => {
  const views = useMemo(
    () => (choice ? scheduleLanguages(choice).map((l) => buildSchedule(medicines, l)).filter((v) => v.slots.length + v.other.length > 0) : []),
    [medicines, choice],
  );
  if (views.length === 0) return null;
  return (
    <div className="mt-5 space-y-3" data-patient-schedule>
      {views.map((v) => (
        <div
          key={v.language}
          lang={v.language}
          className="rounded-lg border p-3 space-y-2"
          style={{ borderColor: `${accent}55`, backgroundColor: `${accent}0d` }}
        >
          {v.title ? (
            <p data-prescription-slip-row className="text-[12px] font-bold uppercase tracking-wide" style={{ color: accent }}>{v.title}</p>
          ) : null}
          {v.slots.map((s) => (
            <div key={s.key} data-prescription-slip-row>
              <p className="text-[12px] font-semibold" style={{ color: accent }}>{s.label}</p>
              <Items items={s.items} />
            </div>
          ))}
          {v.other.map((g) => (
            <div key={g.kind} data-prescription-slip-row>
              <p className="text-[12px] font-semibold text-gray-700">{g.label}</p>
              <Items items={g.items} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};

export default PatientSchedule;
