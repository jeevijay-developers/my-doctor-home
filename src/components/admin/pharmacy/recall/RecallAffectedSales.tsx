import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { classifyRecallRow, contactListToCsv, RECALL_KIND_LABEL, summarizeRecallTrace, type RecallTraceRow } from "@/lib/pharmacy/recall";

const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;

const RecallAffectedSales = ({ rows, batchNumber }: { rows: RecallTraceRow[]; batchNumber: string }) => {
  const s = summarizeRecallTrace(rows);
  return (
    <section className="space-y-2" aria-label="Affected sales">
      <h3 className="text-sm font-semibold">Sales of this batch</h3>
      <p className="text-sm font-medium">{n(s.reachablePatients, "patient", "patients")} will be notified.</p>
      {s.anonymousSales > 0 && <p className="text-sm text-muted-foreground">{n(s.anonymousSales, "anonymous sale", "anonymous sales")} cannot be notified.</p>}
      {s.recordMissingSales > 0 && <p className="text-sm text-muted-foreground">{n(s.recordMissingSales, "sale", "sales")}: patient record no longer available.</p>}
      {s.noPhoneSales > 0 && <p className="text-sm text-muted-foreground">{n(s.noPhoneSales, "sale", "sales")}: no phone number on record.</p>}
      {rows.length > 0 && (
        <>
          <div className="max-h-56 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr><th className="p-2">Date</th><th className="p-2">Patient</th><th className="p-2">Qty</th><th className="p-2">Status</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.sale_id}-${i}`} className="border-t">
                    <td className="p-2">{new Date(r.sale_date).toLocaleDateString("en-IN")}</td>
                    <td className="p-2">{r.patient_name ?? "-"}</td>
                    <td className="p-2">{r.qty}</td>
                    <td className="p-2">{RECALL_KIND_LABEL[classifyRecallRow(r)]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button size="sm" variant="outline" onClick={() => downloadCsv(`recall-contacts-${batchNumber}-${istDateString()}.csv`, contactListToCsv(rows))}>
            <Download className="h-4 w-4 mr-1" />Download contact list
          </Button>
        </>
      )}
    </section>
  );
};

export default RecallAffectedSales;
