import { useState } from "react";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BatchRow } from "@/lib/pharmacy/inventoryList";
import { PharmacyRecallDialog } from "./PharmacyRecallDialog";
import RecallHistoryTab from "./recall/RecallHistoryTab";
import RecallStartTab from "./recall/RecallStartTab";

const PharmacyRecallPage = () => {
  const { profile, can } = useProfile();
  const { visible, loading } = usePharmacyAccess();
  const allowed = visible && can("pharmacy.manage");
  const doctorId = profile?.id as string | undefined;
  const [tab, setTab] = useState("start");
  const [recall, setRecall] = useState<BatchRow | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  if (loading) return null;
  if (!allowed) {
    return (
      <div className="p-6">
        <h1 className="font-heading font-bold text-xl text-primary">Drug recall</h1>
        <p className="text-sm text-muted-foreground mt-1">You do not have access to recalls.</p>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      <div>
        <h1 className="font-heading font-bold text-xl text-primary">Drug recall</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Pick a bad batch to see every sale it went into, set its stock to zero and notify the patients.
        </p>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="start">Start a recall</TabsTrigger>
          <TabsTrigger value="history">Recall history</TabsTrigger>
        </TabsList>
        <TabsContent value="start" className="mt-4">
          {doctorId && <RecallStartTab doctorId={doctorId} enabled={tab === "start"} refreshKey={refreshKey} onRecall={setRecall} />}
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          {doctorId && <RecallHistoryTab doctorId={doctorId} enabled={tab === "history"} refreshKey={refreshKey} />}
        </TabsContent>
      </Tabs>
      {recall && (
        <PharmacyRecallDialog
          batchId={recall.id}
          batchNumber={recall.batch_number}
          itemName={`${recall.item_name}${recall.strength ? ` ${recall.strength}` : ""}`}
          onRecalled={() => setRefreshKey((k) => k + 1)}
          onClose={() => setRecall(null)}
        />
      )}
    </div>
  );
};

export default PharmacyRecallPage;
