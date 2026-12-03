import { useCallback } from "react";
import {
  dmy,
  fetchScheduleK,
  fetchScheduleX,
  scheduleKToCsv,
  scheduleXToCsv,
  type ScheduleKRow,
  type ScheduleXRow,
} from "@/lib/pharmacyCompliance";
import { ExportCsvButton, RegisterShell, TABLE, TD, TH, useRegisterData, type AppliedRange } from "./RegisterParts";

interface Props {
  doctorId: string;
  applied: AppliedRange;
}

const med = (name: string, strength: string | null) => (strength ? `${name} ${strength}` : name);

export function ScheduleKTab({ doctorId, applied }: Props) {
  const fetcher = useCallback(() => fetchScheduleK(doctorId, applied.from, applied.to), [doctorId, applied.from, applied.to]);
  const { rows, error, loading } = useRegisterData<ScheduleKRow>(fetcher, applied);
  return (
    <RegisterShell loading={loading} error={error} notRequested={applied.key === 0}>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Doctor dispensary register. Numbered labels run in one unbroken sequence.</p>
          <ExportCsvButton filename={`schedule-k-${applied.from}-to-${applied.to}.csv`} build={() => scheduleKToCsv(rows ?? [])} disabled={!rows?.length} />
        </div>
        <div className="overflow-x-auto">
          <table className={TABLE}>
            <thead>
              <tr className="border-b">
                <th className={TH}>Label no.</th><th className={TH}>Date</th><th className={TH}>Patient</th>
                <th className={TH}>Medicine</th><th className={TH}>Batch</th><th className={TH}>Qty</th><th className={TH}>Prescriber</th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).length === 0 && (
                <tr><td colSpan={7} className="py-3 text-muted-foreground">No Schedule K entries in this range.</td></tr>
              )}
              {(rows ?? []).map((r) => (
                <tr key={r.sale_line_id} className="border-b">
                  <td className={TD}>{r.label_number}</td>
                  <td className={TD}>{dmy(r.sale_date)}</td>
                  <td className={TD}>
                    {r.patient_name ?? "-"}
                    {(r.patient_age != null || r.patient_gender) && (
                      <span className="text-xs text-muted-foreground"> ({[r.patient_age != null ? `${r.patient_age} yrs` : null, r.patient_gender].filter(Boolean).join(", ")})</span>
                    )}
                  </td>
                  <td className={TD}>{med(r.item_name, r.strength)}</td>
                  <td className={TD}>{r.batch_number ?? "-"}</td>
                  <td className={TD}>{r.qty}</td>
                  <td className={TD}>{r.prescriber_name_snapshot ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </RegisterShell>
  );
}

export function ScheduleXTab({ doctorId, applied }: Props) {
  const fetcher = useCallback(() => fetchScheduleX(doctorId, applied.from, applied.to), [doctorId, applied.from, applied.to]);
  const { rows, error, loading } = useRegisterData<ScheduleXRow>(fetcher, applied);
  return (
    <RegisterShell loading={loading} error={error} notRequested={applied.key === 0}>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Schedule X medicines dispensed or returned.</p>
          <ExportCsvButton filename={`schedule-x-${applied.from}-to-${applied.to}.csv`} build={() => scheduleXToCsv(rows ?? [])} disabled={!rows?.length} />
        </div>
        <div className="overflow-x-auto">
          <table className={TABLE}>
            <thead>
              <tr className="border-b">
                <th className={TH}>Date</th><th className={TH}>Event</th><th className={TH}>Patient</th>
                <th className={TH}>Medicine</th><th className={TH}>Batch</th><th className={TH}>Qty</th><th className={TH}>Prescriber</th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).length === 0 && (
                <tr><td colSpan={7} className="py-3 text-muted-foreground">No Schedule X entries in this range.</td></tr>
              )}
              {(rows ?? []).map((r) => (
                <tr key={`${r.sale_line_id}-${r.direction}-${r.event_at}`} className="border-b">
                  <td className={TD}>{dmy(r.sale_date)}</td>
                  <td className={`${TD} capitalize`}>{r.direction}</td>
                  <td className={TD}>{r.patient_name ?? "-"}</td>
                  <td className={TD}>{med(r.item_name, r.strength)}</td>
                  <td className={TD}>{r.batch_number ?? "-"}</td>
                  <td className={TD}>{r.qty}</td>
                  <td className={TD}>{r.prescriber_name_snapshot ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </RegisterShell>
  );
}
