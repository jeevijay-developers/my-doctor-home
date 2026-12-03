import { useState } from "react";
import { Loader2 } from "lucide-react";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { useProfile } from "@/hooks/useProfile";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import NewSaleTab from "./sale/NewSaleTab";
import RecentSalesTab from "./sale/RecentSalesTab";
import OutstandingTab from "./sale/OutstandingTab";

/** Sales shell: "New sale" (the counter), "Recent sales" (search, bill view, returns) and "Pay later" (unpaid balances by customer). */
const PharmacySalesPage = () => {
  const { visible, loading } = usePharmacyAccess();
  const { can } = useProfile();
  const [tab, setTab] = useState("new");
  const [focusSaleId, setFocusSaleId] = useState<string | null>(null);
  const [unpaidBills, setUnpaidBills] = useState<number | null>(null);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }
  if (!visible) {
    return (
      <div className="p-6">
        <h1 className="font-heading font-bold text-xl text-primary">Sales</h1>
        <p className="text-sm text-muted-foreground mt-1">Pharmacy is not available for your account.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div>
        <h1 className="font-heading font-bold text-xl text-primary">Sales</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Counter sales and returns. Prescriptions are dispensed from the Prescriptions page.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="new">New sale</TabsTrigger>
          <TabsTrigger value="recent">Recent sales</TabsTrigger>
          <TabsTrigger value="paylater" className="gap-1.5">
            Pay later
            {unpaidBills !== null && unpaidBills > 0 && (
              <span className="rounded-full bg-warning/20 px-1.5 text-xs font-semibold text-warning" data-testid="paylater-count" aria-label={`${unpaidBills} unpaid bills`}>{unpaidBills}</span>
            )}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="new">
          {can("pharmacy.dispense") ? (
            <NewSaleTab
              active={tab === "new"}
              onRecorded={(id) => { setFocusSaleId(id); setTab("recent"); }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">You do not have permission to sell medicines.</p>
          )}
        </TabsContent>
        <TabsContent value="recent">
          <RecentSalesTab active={tab === "recent"} focusSaleId={focusSaleId} onFocusHandled={() => setFocusSaleId(null)} onOpenPayLater={() => setTab("paylater")} />
        </TabsContent>
        <TabsContent value="paylater">
          <OutstandingTab active={tab === "paylater"} onBillCount={setUnpaidBills} />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default PharmacySalesPage;
