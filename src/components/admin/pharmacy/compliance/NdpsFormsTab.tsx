import { useCallback, useState } from "react";
import {
  dispensedToText,
  dmy,
  fetchNdpsForm,
  groupNdpsByItem,
  ndpsFormToCsv,
  NDPS_UNRECORDED_NOTE,
  type NdpsFormCode,
  type NdpsFormRow,
} from "@/lib/pharmacyCompliance";
import { ExportCsvButton, NOT_REC, RegisterShell, TABLE, TD, TH, useRegisterData, type AppliedRange } from "./RegisterParts";

const FORMS: Array<{ code: NdpsFormCode; label: string }> = [
  { code: "3D", label: "Form 3D (daily account)" },
  { code: "3E", label: "Form 3E (per patient)" },
  { code: "3H", label: "Form 3H (daily account, reduced)" },
];

export default function NdpsFormsTab({ doctorId, applied }: { doctorId: string; applied: AppliedRange }) {
  const [form, setForm] = useState<NdpsFormCode>("3D");
  const fetcher = useCallback(() => fetchNdpsForm(doctorId, form, applied.from, applied.to), [doctorId, form, applied.from, applied.to]);
  const { rows, error, loading } = useRegisterData<NdpsFormRow>(fetcher, applied, form);
  const groups = groupNdpsByItem(rows ?? []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="text-sm">
          <span className="mr-2">Form</span>
          <select
            value={form}
            onChange={(e) => setForm(e.target.value as NdpsFormCode)}
            className="h-10 rounded-md border border-input bg-background px-3 text-sm print:hidden"
          >
            {FORMS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}
          </select>
        </label>
        <ExportCsvButton filename={`ndps-form-${form}-${applied.from}-to-${applied.to}.csv`} build={() => ndpsFormToCsv(rows ?? [], form)} disabled={!rows?.length} />
      </div>

      <p className="text-xs text-muted-foreground">
        These forms are built from your stock and sales records. Not recorded in the app: {NDPS_UNRECORDED_NOTE.join("; ")}.
      </p>

      <RegisterShell loading={loading} error={error} notRequested={applied.key === 0}>
        {groups.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">No NDPS entries in this range.</p>
        ) : (
          groups.map((g) => (
            <section key={g.itemId} aria-label={g.title} className="mb-6 break-inside-avoid">
              <h3 className="mb-2 font-heading text-sm font-semibold">{g.title}</h3>
              <div className="overflow-x-auto">
                {form === "3E" ? (
                  <table className={TABLE}>
                    <thead>
                      <tr className="border-b">
                        <th className={TH}>Date</th><th className={TH}>Patient</th><th className={TH}>Address</th><th className={TH}>Phone</th>
                        <th className={TH}>Illness</th><th className={TH}>Qty</th><th className={TH}>Remarks</th><th className={TH}>Registration no.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map((r, i) => (
                        <tr key={`${r.sale_id}-${i}`} className="border-b">
                          <td className={TD}>{dmy(r.entry_date)}</td>
                          <td className={TD}>{r.patient_name ?? "-"}</td>
                          <td className={TD}>{r.patient_address ?? "-"}</td>
                          <td className={TD}>{r.patient_phone ?? "-"}</td>
                          <td className={TD}>{r.illness || NOT_REC}</td>
                          <td className={TD}>{r.drug_qty}</td>
                          <td className={TD}>{r.remarks ?? ""}</td>
                          <td className={TD}>{NOT_REC}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className={TABLE}>
                    <thead>
                      <tr className="border-b">
                        <th className={TH}>Date</th><th className={TH}>Opening</th><th className={TH}>Received</th><th className={TH}>Received from</th>
                        <th className={TH}>Supplier invoice no.</th><th className={TH}>Dispensed</th><th className={TH}>Dispensed to</th>
                        <th className={TH}>Returned</th><th className={TH}>Closing</th><th className={TH}>Authorised limit</th><th className={TH}>Day closed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map((r) => (
                        <tr key={`${r.entry_date}`} className="border-b">
                          <td className={TD}>{dmy(r.entry_date)}</td>
                          <td className={TD}>{r.opening_stock}</td>
                          <td className={TD}>{r.qty_received ?? 0}</td>
                          <td className={TD}>
                            {r.received_from ?? "-"}
                            {r.document_ref && <span className="block text-xs text-muted-foreground">GRN {r.document_ref}</span>}
                          </td>
                          <td className={TD}>{NOT_REC}</td>
                          <td className={TD}>{r.qty_dispensed ?? 0}</td>
                          <td className={TD}>{dispensedToText(r.dispensed_to, form)}</td>
                          <td className={TD}>{r.qty_returned ?? 0}</td>
                          <td className={TD}>{r.closing_stock}</td>
                          <td className={TD}>{r.authorised_limit ?? NOT_REC}</td>
                          <td className={TD}>{r.day_closed ? "Yes" : "No"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          ))
        )}
      </RegisterShell>
    </div>
  );
}
