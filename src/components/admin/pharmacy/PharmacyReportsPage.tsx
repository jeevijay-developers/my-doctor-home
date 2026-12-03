import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { useProfile } from "@/hooks/useProfile";
import {
  defaultRange, fetchMarginTotals, fetchSalesReport, RANGE_PRESETS, salesTotals, validateRange,
  type DateRange, type RangePreset,
} from "@/lib/pharmacy/reports";
import ExpiryLossTab from "./reports/ExpiryLossTab";
import GstTab from "./reports/GstTab";
import MarginTab from "./reports/MarginTab";
import PaymentsTab from "./reports/PaymentsTab";
import PurchasesTab from "./reports/PurchasesTab";
import ReportKpis from "./reports/ReportKpis";
import SalesTab from "./reports/SalesTab";
import TopItemsTab from "./reports/TopItemsTab";
import { useReport } from "./reports/useReport";

type TabKey = "sales" | "gst" | "top" | "payments" | "margin" | "purchases" | "expiry";

const PharmacyReportsPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, can } = useProfile();
  const doctorId = profile?.id as string | undefined;
  const canManage = can("pharmacy.manage");
  const canPurchases = canManage || can("pharmacy.purchase");
  const enabled = !!(visible && doctorId && can("pharmacy.view"));

  const [range, setRange] = useState<DateRange>(() => defaultRange("last30"));
  const [draft, setDraft] = useState<DateRange>(range);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("sales");

  const rangeKey = `${doctorId}|${range.from}|${range.to}`;
  // One daily sales fetch feeds the KPI strip, the Sales tab and its chart.
  const daily = useReport(enabled, rangeKey, () => fetchSalesReport(doctorId as string, range, "day"));
  // Cost-based KPIs: a convenience, so a failure just shows a dash.
  const margin = useReport(enabled && canManage, rangeKey, () => fetchMarginTotals(doctorId as string, range).catch(() => null));
  const totals = useMemo(() => (daily.data ? salesTotals(daily.data) : null), [daily.data]);

  const applyPreset = (p: RangePreset) => {
    const r = defaultRange(p);
    setRange(r); setDraft(r); setRangeError(null);
  };
  const apply = () => {
    const err = validateRange(draft.from, draft.to);
    setRangeError(err);
    if (!err) setRange({ ...draft });
  };

  if (accessLoading) return null;
  if (!visible) return <div className="p-6"><p className="text-sm text-muted-foreground">Pharmacy is not available for this account.</p></div>;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div>
        <h1 className="font-heading font-bold text-xl text-primary">Reports</h1>
        <p className="text-sm text-muted-foreground">Sales, GST and stock reports. All dates are India time (IST).</p>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Date range presets">
          {RANGE_PRESETS.map((p) => {
            const r = defaultRange(p.key);
            const active = r.from === range.from && r.to === range.to;
            return <Button key={p.key} size="sm" variant={active ? "default" : "outline"} aria-pressed={active} onClick={() => applyPreset(p.key)}>{p.label}</Button>;
          })}
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); apply(); }}>
          <label className="text-sm space-y-1">
            <span className="block text-muted-foreground">From</span>
            <Input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className="w-40" />
          </label>
          <label className="text-sm space-y-1">
            <span className="block text-muted-foreground">To</span>
            <Input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className="w-40" />
          </label>
          <Button type="submit" size="sm" className="h-10">Apply</Button>
        </form>
        {rangeError && <p role="alert" className="text-sm text-destructive">{rangeError}</p>}
      </div>

      <ReportKpis totals={daily.error ? null : totals} margin={margin.data} showCost={canManage} />

      {doctorId && (
        <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="sales">Sales</TabsTrigger>
            <TabsTrigger value="gst">GST</TabsTrigger>
            <TabsTrigger value="top">Top items</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
            {canManage && <TabsTrigger value="margin">Margin</TabsTrigger>}
            {canPurchases && <TabsTrigger value="purchases">Purchases</TabsTrigger>}
            {canManage && <TabsTrigger value="expiry">Expiry loss</TabsTrigger>}
          </TabsList>
          <TabsContent value="sales"><SalesTab doctorId={doctorId} range={range} daily={daily} /></TabsContent>
          <TabsContent value="gst"><GstTab doctorId={doctorId} range={range} /></TabsContent>
          <TabsContent value="top"><TopItemsTab doctorId={doctorId} range={range} /></TabsContent>
          <TabsContent value="payments"><PaymentsTab doctorId={doctorId} range={range} /></TabsContent>
          {canManage && <TabsContent value="margin"><MarginTab doctorId={doctorId} range={range} /></TabsContent>}
          {canPurchases && <TabsContent value="purchases"><PurchasesTab doctorId={doctorId} range={range} /></TabsContent>}
          {canManage && <TabsContent value="expiry"><ExpiryLossTab doctorId={doctorId} range={range} /></TabsContent>}
        </Tabs>
      )}
    </div>
  );
};

export default PharmacyReportsPage;
