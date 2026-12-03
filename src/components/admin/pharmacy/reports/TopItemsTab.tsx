import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchTopItems, itemLabel, reportFilename, topItemsToCsv, type DateRange, type TopBy, type TopItemRow } from "@/lib/pharmacy/reports";
import { NativeSelect } from "../inventory/InventoryShared";
import ReportShell from "./ReportShell";
import ReportTable, { type Col } from "./ReportTable";
import { fmtInt, fmtRupees } from "./reportFormat";
import { useReport } from "./useReport";

const LIMITS = [10, 20, 50, 100];

const TopItemsTab = ({ doctorId, range }: { doctorId: string; range: DateRange }) => {
  const [by, setBy] = useState<TopBy>("revenue");
  const [limit, setLimit] = useState(20);
  const state = useReport(true, `${doctorId}|${range.from}|${range.to}|${by}|${limit}`, () => fetchTopItems(doctorId, range, by, limit));
  const rows = state.data ?? [];
  const peak = Math.max(1, ...rows.map((r) => (by === "revenue" ? r.revenue : r.quantity)));

  const bar = (r: TopItemRow) => (
    <span className="inline-block h-2 rounded bg-primary/70 align-middle" style={{ width: `${Math.max(2, ((by === "revenue" ? r.revenue : r.quantity) / peak) * 100)}%`, minWidth: 4 }} aria-hidden />
  );
  const cols: Col<TopItemRow>[] = [
    { header: "Item", cell: (r) => itemLabel(r.name, r.strength) },
    { header: "Quantity sold", num: true, cell: (r) => fmtInt(r.quantity) },
    { header: "Revenue", num: true, cell: (r) => fmtRupees(r.revenue) },
    { header: "Share of top list", cell: (r) => <span className="block w-24 md:w-32">{bar(r)}</span> },
  ];

  return (
    <ReportShell
      loading={state.loading} error={state.error} onRetry={state.retry} empty={rows.length === 0}
      note="Revenue includes GST."
      exports={[{ label: "Export CSV", onClick: () => downloadCsv(reportFilename(`top-items-by-${by}`, range), topItemsToCsv(rows)) }]}
      controls={
        <>
          <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Rank items by">
            {(["revenue", "quantity"] as const).map((b) => (
              <Button key={b} size="sm" variant={by === b ? "default" : "ghost"} aria-pressed={by === b} onClick={() => setBy(b)}>
                {b === "revenue" ? "By revenue" : "By quantity"}
              </Button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            Show
            <NativeSelect aria-label="Number of items" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
              {LIMITS.map((n) => <option key={n} value={n}>Top {n}</option>)}
            </NativeSelect>
          </label>
        </>
      }
    >
      <ReportTable cols={cols} rows={rows} rowKey={(r) => r.item_id} caption="Top selling items" />
    </ReportShell>
  );
};

export default TopItemsTab;
