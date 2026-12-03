import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { expiryLossToCsv, fetchExpiryLoss, fetchExpiryLossTotals, itemLabel, reportFilename, type DateRange, type ExpiryLossRow } from "@/lib/pharmacy/reports";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import { fmtInt, fmtRupees } from "./reportFormat";
import { useReport } from "./useReport";

const ExpiryLossTab = ({ doctorId, range }: { doctorId: string; range: DateRange }) => {
  const state = useReport(true, `${doctorId}|${range.from}|${range.to}`, async () => {
    const [rows, totals] = await Promise.all([fetchExpiryLoss(doctorId, range), fetchExpiryLossTotals(doctorId, range)]);
    return { rows, totals };
  });
  const rows = state.data?.rows ?? [];
  const totals = state.data?.totals ?? null;
  const cols: Col<ExpiryLossRow>[] = [
    { header: "Item", cell: (r) => itemLabel(r.name, r.strength), total: "Total" },
    { header: "Batches", num: true, cell: (r) => fmtInt(r.batches), total: totals ? fmtInt(totals.batches) : "" },
    { header: "Quantity", num: true, cell: (r) => fmtInt(r.quantity), total: totals ? fmtInt(totals.quantity) : "" },
    { header: "Cost lost", num: true, cell: (r) => fmtRupees(r.cost_lost), total: totals ? fmtRupees(totals.cost_lost) : "" },
  ];
  return (
    <ReportShell
      loading={state.loading} error={state.error} onRetry={state.retry} empty={rows.length === 0}
      emptyText="No expired stock was written off in this date range."
      note="Stock written off as expired. Cost is based on current batch cost."
      exports={[{ label: "Export CSV", onClick: () => downloadCsv(reportFilename("expiry-loss", range), expiryLossToCsv(rows, totals)) }]}
    >
      <ReportTable cols={cols} rows={rows} rowKey={(r) => r.item_id} caption="Expiry loss by item" />
    </ReportShell>
  );
};

export default ExpiryLossTab;
