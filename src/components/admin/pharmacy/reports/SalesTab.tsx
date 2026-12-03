import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  fetchSalesReport, reportFilename, salesToCsv, salesTotals, type DateRange, type SalesGroup, type SalesRow,
} from "@/lib/pharmacy/reports";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import SalesChart from "./SalesChart";
import { fmtDay, fmtInt, fmtMonth, fmtRupees } from "./reportFormat";
import { useReport, type ReportState } from "./useReport";

interface Props { doctorId: string; range: DateRange; daily: ReportState<SalesRow[]> }

const SalesTab = ({ doctorId, range, daily }: Props) => {
  const [group, setGroup] = useState<SalesGroup>("day");
  const monthly = useReport(group === "month", `${doctorId}|${range.from}|${range.to}|m`, () => fetchSalesReport(doctorId, range, "month"));
  const state = group === "day" ? daily : monthly;
  const rows = state.data ?? [];
  const t = salesTotals(rows);
  const fmtPeriod = group === "month" ? fmtMonth : fmtDay;

  const cols: Col<SalesRow>[] = [
    { header: group === "month" ? "Month" : "Date", cell: (r) => fmtPeriod(r.period), total: "Total" },
    { header: "Bills", num: true, cell: (r) => fmtInt(r.bills), total: fmtInt(t.bills) },
    { header: "Gross sales", num: true, cell: (r) => fmtRupees(r.gross_sales), total: fmtRupees(t.gross_sales) },
    { header: "Returns", num: true, cell: (r) => fmtRupees(r.returns_amount), total: fmtRupees(t.returns_amount) },
    { header: "Net sales", num: true, cell: (r) => fmtRupees(r.net_sales), total: fmtRupees(t.net_sales) },
    { header: "GST collected", num: true, cell: (r) => fmtRupees(r.gst_collected), total: fmtRupees(t.gst_collected) },
    { header: "Items sold", num: true, cell: (r) => fmtInt(r.items_sold), total: fmtInt(t.items_sold) },
  ];

  return (
    <ReportShell
      loading={state.loading} error={state.error} onRetry={state.retry} empty={rows.length === 0}
      note="GST is included in sales figures. Returns are counted on the day they were made."
      exports={[{ label: "Export CSV", onClick: () => downloadCsv(reportFilename(`sales-${group}`, range), salesToCsv(rows, group)) }]}
      controls={
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Group sales by">
          {(["day", "month"] as const).map((g) => (
            <Button key={g} size="sm" variant={group === g ? "default" : "ghost"} aria-pressed={group === g} onClick={() => setGroup(g)}>
              {g === "day" ? "By day" : "By month"}
            </Button>
          ))}
        </div>
      }
    >
      <SalesChart rows={rows} group={group} />
      <ReportTable cols={cols} rows={rows} rowKey={(r) => r.period} caption={`Sales by ${group}`} />
    </ReportShell>
  );
};

export default SalesTab;
