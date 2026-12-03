import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { fetchGstSummary, fetchHsnSummary, gstToCsv, gstTotals, hsnLabel, hsnToCsv, hsnTotals, reportFilename, type DateRange, type GstRow, type HsnRow } from "@/lib/pharmacy/reports";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import { fmtInt, fmtRupees } from "./reportFormat";
import { useReport } from "./useReport";

const GstTab = ({ doctorId, range }: { doctorId: string; range: DateRange }) => {
  const key = `${doctorId}|${range.from}|${range.to}`;
  const gst = useReport(true, key, () => fetchGstSummary(doctorId, range));
  const hsn = useReport(true, key, () => fetchHsnSummary(doctorId, range));
  const slabs = gst.data ?? [];
  const hsns = hsn.data ?? [];
  const g = gstTotals(slabs);
  const h = hsnTotals(hsns);

  const slabCols: Col<GstRow>[] = [
    { header: "GST rate", cell: (r) => `${fmtInt(r.rate_percent)}%`, total: "Total" },
    { header: "Taxable value", num: true, cell: (r) => fmtRupees(r.taxable_value), total: fmtRupees(g.taxable_value) },
    { header: "GST", num: true, cell: (r) => fmtRupees(r.gst_amount), total: fmtRupees(g.gst_amount) },
    { header: "CGST", num: true, cell: (r) => fmtRupees(r.cgst_amount), total: fmtRupees(g.cgst_amount) },
    { header: "SGST", num: true, cell: (r) => fmtRupees(r.sgst_amount), total: fmtRupees(g.sgst_amount) },
    { header: "Lines", num: true, cell: (r) => fmtInt(r.lines), total: fmtInt(g.lines) },
    { header: "Returns (taxable)", num: true, cell: (r) => fmtRupees(r.returns_taxable_value), total: fmtRupees(g.returns_taxable_value) },
    { header: "Returns (GST)", num: true, cell: (r) => fmtRupees(r.returns_gst_amount), total: fmtRupees(g.returns_gst_amount) },
  ];
  const hsnCols: Col<HsnRow>[] = [
    { header: "HSN code", cell: (r) => hsnLabel(r.hsn_code), total: "Total" },
    { header: "GST rate", num: true, cell: (r) => `${fmtInt(r.rate_percent)}%`, total: "" },
    { header: "Quantity", num: true, cell: (r) => fmtInt(r.quantity), total: fmtInt(h.quantity) },
    { header: "Taxable value", num: true, cell: (r) => fmtRupees(r.taxable_value), total: fmtRupees(h.taxable_value) },
    { header: "GST", num: true, cell: (r) => fmtRupees(r.gst_amount), total: fmtRupees(h.gst_amount) },
  ];

  return (
    <div className="space-y-6">
      <ReportShell
        loading={gst.loading} error={gst.error} onRetry={gst.retry} empty={slabs.length === 0}
        note="Taxable values and GST are after returns. CGST/SGST split assumes intra-state sales (half each)."
        exports={[{ label: "Export GST CSV", onClick: () => downloadCsv(reportFilename("gst", range), gstToCsv(slabs)) }]}
        controls={<h2 className="font-heading font-semibold">GST by rate</h2>}
      >
        <ReportTable cols={slabCols} rows={slabs} rowKey={(r) => String(r.rate_percent)} caption="GST by rate slab" />
      </ReportShell>
      <ReportShell
        loading={hsn.loading} error={hsn.error} onRetry={hsn.retry} empty={hsns.length === 0}
        exports={[{ label: "Export HSN CSV", onClick: () => downloadCsv(reportFilename("hsn", range), hsnToCsv(hsns)) }]}
        controls={<h2 className="font-heading font-semibold">HSN summary</h2>}
      >
        <ReportTable cols={hsnCols} rows={hsns} rowKey={(r, i) => `${r.hsn_code ?? "none"}-${r.rate_percent}-${i}`} caption="HSN summary" />
      </ReportShell>
    </div>
  );
};

export default GstTab;
