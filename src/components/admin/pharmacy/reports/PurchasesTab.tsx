import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { fetchPurchaseSummary, purchasesToCsv, reportFilename, round2, type DateRange, type PurchaseRow } from "@/lib/pharmacy/reports";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import { fmtInt, fmtRupees } from "./reportFormat";
import { useReport } from "./useReport";

const PurchasesTab = ({ doctorId, range }: { doctorId: string; range: DateRange }) => {
  const state = useReport(true, `${doctorId}|${range.from}|${range.to}`, () => fetchPurchaseSummary(doctorId, range));
  const rows = state.data ?? [];
  const s = (pick: (r: PurchaseRow) => number) => rows.reduce((a, r) => a + pick(r), 0);
  const cols: Col<PurchaseRow>[] = [
    { header: "Supplier", cell: (r) => r.supplier_name ?? "No supplier", total: "Total" },
    { header: "Receipts (GRNs)", num: true, cell: (r) => fmtInt(r.grns), total: fmtInt(s((r) => r.grns)) },
    { header: "Items received", num: true, cell: (r) => fmtInt(r.items_received), total: fmtInt(s((r) => r.items_received)) },
    { header: "Quantity received", num: true, cell: (r) => fmtInt(r.quantity_received), total: fmtInt(s((r) => r.quantity_received)) },
    { header: "Value at cost", num: true, cell: (r) => fmtRupees(r.value_at_cost), total: fmtRupees(round2(s((r) => r.value_at_cost))) },
  ];
  return (
    <ReportShell
      loading={state.loading} error={state.error} onRetry={state.retry} empty={rows.length === 0}
      note={`Stock received against purchase orders, by supplier.${rows.length >= 500 ? " Showing the first 500 suppliers." : ""}`}
      exports={[{ label: "Export CSV", onClick: () => downloadCsv(reportFilename("purchases", range), purchasesToCsv(rows)) }]}
    >
      <ReportTable cols={cols} rows={rows} rowKey={(r, i) => r.supplier_id ?? `none-${i}`} caption="Purchases by supplier" />
    </ReportShell>
  );
};

export default PurchasesTab;
