import { CheckCircle2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buildRecallRecordHtml, type RecallRecordInput } from "@/lib/pharmacy/recall";

/** Opens the recall record in a new window and prints it. */
function printRecallRecord(input: RecallRecordInput) {
  const w = window.open("", "_blank", "width=700,height=800");
  if (!w) return false;
  w.document.write(buildRecallRecordHtml(input));
  w.document.close();
  w.focus();
  w.print();
  return true;
}

const RecallResultView = ({ record, onDone }: { record: RecallRecordInput; onDone: () => void }) => {
  const r = record.result;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <div className="space-y-3" role="status">
      <div className="flex items-center gap-2 font-medium text-success"><CheckCircle2 className="h-5 w-5" />Recall recorded</div>
      <ul className="list-disc pl-5 text-sm space-y-1">
        <li>{plural(r.patients_notified, "patient queued", "patients queued")} for a WhatsApp message.</li>
        <li>Stock set to zero: {r.stock_zeroed}.</li>
        {r.anonymous_sales > 0 && <li>{plural(r.anonymous_sales, "anonymous sale", "anonymous sales")} could not be reached.</li>}
        {r.unreachable_sales > 0 && <li>{plural(r.unreachable_sales, "sale", "sales")} with no usable patient phone or record.</li>}
        <li>{r.supplier_name ? `Return the stock to ${r.supplier_name}.` : "No supplier on record for this batch."}</li>
      </ul>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => { printRecallRecord(record); }}><Printer className="h-4 w-4 mr-1" />Print recall record</Button>
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
};

export default RecallResultView;
