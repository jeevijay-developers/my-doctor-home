import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { fetchSalesByPayment, paymentLabel, paymentsToCsv, paymentTotals, reportFilename, sharePercent, type DateRange, type PaymentRow } from "@/lib/pharmacy/reports";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import { fmtInt, fmtPercent, fmtRupees } from "./reportFormat";
import { useReport } from "./useReport";

const PaymentsTab = ({ doctorId, range }: { doctorId: string; range: DateRange }) => {
  const state = useReport(true, `${doctorId}|${range.from}|${range.to}`, () => fetchSalesByPayment(doctorId, range));
  const rows = state.data ?? [];
  const t = paymentTotals(rows);
  const cols: Col<PaymentRow>[] = [
    { header: "Payment mode", cell: (r) => paymentLabel(r.payment_method), total: "Total" },
    { header: "Bills", num: true, cell: (r) => fmtInt(r.bills), total: fmtInt(t.bills) },
    { header: "Gross sales", num: true, cell: (r) => fmtRupees(r.gross_sales), total: fmtRupees(t.gross_sales) },
    { header: "Returns", num: true, cell: (r) => fmtRupees(r.returns_amount), total: fmtRupees(t.returns_amount) },
    { header: "Net sales", num: true, cell: (r) => fmtRupees(r.net_sales), total: fmtRupees(t.net_sales) },
    { header: "Share of net", num: true, cell: (r) => fmtPercent(sharePercent(r.net_sales, t.net_sales)), total: "" },
  ];
  return (
    <ReportShell
      loading={state.loading} error={state.error} onRetry={state.retry} empty={rows.length === 0}
      note="Net sales include GST. 'Not recorded' means the bill had no payment mode."
      exports={[{ label: "Export CSV", onClick: () => downloadCsv(reportFilename("payments", range), paymentsToCsv(rows)) }]}
    >
      {t.net_sales > 0 && (
        <div className="flex h-3 w-full overflow-hidden rounded bg-muted" role="img"
          aria-label={rows.map((r) => `${paymentLabel(r.payment_method)} ${fmtPercent(sharePercent(r.net_sales, t.net_sales))}`).join(", ")}>
          {rows.filter((r) => r.net_sales > 0).map((r, i) => (
            <div key={r.payment_method} style={{ width: `${sharePercent(r.net_sales, t.net_sales)}%`, opacity: 1 - i * 0.15 }} className="bg-primary" title={paymentLabel(r.payment_method)} />
          ))}
        </div>
      )}
      <ReportTable cols={cols} rows={rows} rowKey={(r) => r.payment_method} caption="Sales by payment mode" />
    </ReportShell>
  );
};

export default PaymentsTab;
