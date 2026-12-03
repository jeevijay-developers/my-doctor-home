import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { fetchMarginReport, fetchMarginTotals, marginToCsv, reportFilename, type DateRange, type MarginRow } from "@/lib/pharmacy/reports";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import { fmtInt, fmtPercent, fmtRupees } from "./reportFormat";
import { useReport } from "./useReport";

const MarginTab = ({ doctorId, range }: { doctorId: string; range: DateRange }) => {
  const key = `${doctorId}|${range.from}|${range.to}`;
  const state = useReport(true, key, async () => {
    const [rows, totals] = await Promise.all([fetchMarginReport(doctorId, range), fetchMarginTotals(doctorId, range)]);
    return { rows, totals };
  });
  const rows = state.data?.rows ?? [];
  const totals = state.data?.totals ?? null;
  const cols: Col<MarginRow>[] = [
    { header: "Item", cell: (r) => r.name, total: "Total" },
    { header: "Quantity", num: true, cell: (r) => fmtInt(r.quantity), total: totals ? fmtInt(totals.quantity) : "" },
    { header: "Revenue (ex-GST)", num: true, cell: (r) => fmtRupees(r.revenue_ex_gst), total: totals ? fmtRupees(totals.revenue_ex_gst) : "" },
    { header: "Cost", num: true, cell: (r) => fmtRupees(r.cost), total: totals ? fmtRupees(totals.cost) : "" },
    { header: "Margin", num: true, cell: (r) => fmtRupees(r.margin), total: totals ? fmtRupees(totals.margin) : "" },
    { header: "Margin %", num: true, cell: (r) => fmtPercent(r.margin_percent), total: totals ? fmtPercent(totals.margin_percent) : "" },
  ];
  return (
    <ReportShell
      loading={state.loading} error={state.error} onRetry={state.retry} empty={rows.length === 0}
      note={`Revenue is before GST. Cost is based on current batch cost, so later price changes also move past margins.${rows.length >= 500 ? " Showing the 500 items with the highest margin; totals cover all items." : ""}`}
      exports={[{ label: "Export CSV", onClick: () => downloadCsv(reportFilename("margin", range), marginToCsv(rows, totals)) }]}
    >
      <ReportTable cols={cols} rows={rows} rowKey={(r) => r.item_id} caption="Margin by item" />
    </ReportShell>
  );
};

export default MarginTab;
