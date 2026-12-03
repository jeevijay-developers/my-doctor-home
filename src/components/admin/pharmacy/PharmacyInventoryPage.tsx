import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { useToast } from "@/hooks/use-toast";
import {
  DEFAULT_BATCH_FILTERS, DEFAULT_STOCK_FILTERS, fetchExpiredBatchIds, fetchInventorySummary, writeOffErrorMessage,
  type BatchFilters, type BatchRow, type InventorySummary, type StockFilters, type StockRow,
} from "@/lib/pharmacy/inventoryList";
import AdjustDialog, { type AdjustTarget } from "./inventory/AdjustDialog";
import BatchesTab from "./inventory/BatchesTab";
import HistoryDialog, { type HistoryTarget } from "./inventory/HistoryDialog";
import InventoryKpis from "./inventory/InventoryKpis";
import { fmtMoney, fmtQty } from "./inventory/inventoryFormat";
import ReorderTab from "./inventory/ReorderTab";
import StockTab from "./inventory/StockTab";
import WriteOffDialog from "./inventory/WriteOffDialog";

type TabKey = "stock" | "batches" | "reorder";

const PharmacyInventoryPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, can } = useProfile();
  const { toast } = useToast();
  const doctorId = profile?.id as string | undefined;
  const canManage = can("pharmacy.manage");
  const canPurchase = can("pharmacy.purchase") || canManage;
  const enabled = !!(visible && doctorId);

  const [params] = useSearchParams();
  const startTab = params.get("tab");
  const [tab, setTab] = useState<TabKey>(startTab === "batches" || startTab === "reorder" ? startTab : "stock");
  const [stockFilters, setStockFilters] = useState<StockFilters>(DEFAULT_STOCK_FILTERS);
  const [batchFilters, setBatchFilters] = useState<BatchFilters>(DEFAULT_BATCH_FILTERS);
  const [itemLabel, setItemLabel] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null);
  const [historyFor, setHistoryFor] = useState<HistoryTarget | null>(null);
  const [writeOff, setWriteOff] = useState<{ ids: string[]; summary: string } | null>(null);

  useEffect(() => {
    if (!enabled || !doctorId) return;
    let live = true;
    fetchInventorySummary(doctorId)
      .then((s) => { if (live) { setSummary(s); setSummaryError(null); } })
      .catch((e: Error) => { if (live) setSummaryError(e.message); });
    return () => { live = false; };
  }, [enabled, doctorId, refreshKey]);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  // KPI cards jump to the matching list.
  const showStock = (filter: StockFilters["filter"]) => { setStockFilters({ ...DEFAULT_STOCK_FILTERS, filter, sort: filter === "low" || filter === "out" ? "stock_asc" : "name" }); setTab("stock"); };
  const showBatches = (status: BatchFilters["status"]) => { setBatchFilters({ ...DEFAULT_BATCH_FILTERS, status }); setItemLabel(null); setTab("batches"); };
  const viewItemBatches = (s: StockRow) => { setBatchFilters({ ...DEFAULT_BATCH_FILTERS, itemId: s.item_id, showEmpty: true }); setItemLabel(s.name); setTab("batches"); };

  const startWriteOffAll = async () => {
    if (!doctorId) return;
    try {
      const ids = await fetchExpiredBatchIds(doctorId);
      if (ids.length === 0) { toast({ title: "No expired stock to write off" }); refresh(); return; }
      const s = summary;
      const partial = s && s.expiredBatches > ids.length;
      setWriteOff({
        ids,
        summary: s
          ? `${partial ? `The ${ids.length} oldest of ${s.expiredBatches}` : `${s.expiredBatches}`} expired batch${ids.length === 1 ? "" : "es"} will be removed from stock (${fmtQty(s.expiredQty)} units${canManage ? `, cost ${fmtMoney(s.expiredValueCost)}` : ""}).`
          : `${ids.length} expired batches will be removed from stock.`,
      });
    } catch (e) {
      toast({ title: "Could not load expired batches", description: writeOffErrorMessage(e), variant: "destructive" });
    }
  };

  const startWriteOffOne = (b: BatchRow) =>
    setWriteOff({ ids: [b.id], summary: `${b.item_name}, batch ${b.batch_number}: ${fmtQty(b.stock_qty)} units will be removed from stock.` });

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">Pharmacy is not available for this account.</p>
      </div>
    );
  }

  const expiredCount = summary?.expiredBatches ?? 0;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-heading font-bold text-xl text-primary">Inventory</h1>
          <p className="text-sm text-muted-foreground">Stock levels, batches and expiry. Expired stock cannot be sold.</p>
        </div>
        <Button size="sm" variant="outline" onClick={refresh} aria-label="Refresh inventory"><RefreshCw className="h-4 w-4 mr-1" />Refresh</Button>
      </div>

      {summaryError && (
        <Alert variant="destructive"><AlertDescription>Could not load the summary: {summaryError}</AlertDescription></Alert>
      )}

      <InventoryKpis
        summary={summaryError ? null : summary}
        showCost={canManage}
        onLow={() => setTab("reorder")}
        onOut={() => showStock("out")}
        onExpiring={() => showBatches("expiring")}
        onExpired={() => showBatches("expired")}
      />

      {expiredCount > 0 && canManage && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{expiredCount} expired batch{expiredCount === 1 ? " is" : "es are"} still on the shelf. They cannot be sold; write them off once they are removed.</span>
            <Button size="sm" variant="outline" onClick={() => void startWriteOffAll()}>Write off expired stock</Button>
          </AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
        <TabsList>
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="batches">
            Batches{expiredCount > 0 && <Badge variant="outline" className="ml-2 border-transparent bg-destructive/15 text-destructive">{expiredCount} expired</Badge>}
          </TabsTrigger>
          <TabsTrigger value="reorder">
            Reorder{summary && summary.lowStockItems > 0 && <Badge variant="outline" className="ml-2 border-transparent bg-warning/20 text-warning">{summary.lowStockItems}</Badge>}
          </TabsTrigger>
        </TabsList>

        {doctorId && (
          <>
            <TabsContent value="stock">
              <StockTab doctorId={doctorId} enabled={enabled && tab === "stock"} refreshKey={refreshKey} filters={stockFilters} onFilters={setStockFilters} showCost={canManage} onViewBatches={viewItemBatches} />
            </TabsContent>
            <TabsContent value="batches">
              <BatchesTab
                doctorId={doctorId} enabled={enabled && tab === "batches"} refreshKey={refreshKey} filters={batchFilters}
                onFilters={setBatchFilters} itemLabel={itemLabel} canManage={canManage}
                onAdjust={setAdjusting} onHistory={setHistoryFor} onWriteOff={startWriteOffOne}
              />
            </TabsContent>
            <TabsContent value="reorder">
              <ReorderTab doctorId={doctorId} enabled={enabled && tab === "reorder"} refreshKey={refreshKey} canPurchase={canPurchase} />
            </TabsContent>
          </>
        )}
      </Tabs>

      <AdjustDialog batch={adjusting} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); toast({ title: "Stock adjusted" }); refresh(); }} />
      <HistoryDialog batch={historyFor} onClose={() => setHistoryFor(null)} />
      <WriteOffDialog
        batchIds={writeOff?.ids ?? null}
        summary={writeOff?.summary ?? ""}
        onClose={() => setWriteOff(null)}
        onDone={(n) => { setWriteOff(null); toast({ title: `${n} expired batch${n === 1 ? "" : "es"} written off` }); refresh(); }}
      />
    </div>
  );
};

export default PharmacyInventoryPage;
