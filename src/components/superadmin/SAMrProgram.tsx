import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import SAMrReview from "./SAMrReview";
import SAMrCommissions from "./SAMrCommissions";
import SAMrCommissionSettings from "./SAMrCommissionSettings";

// MR Program: the MR list (unchanged), all commissions, and the commission / discount settings.
const SAMrProgram = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("mr.manage");
  return (
    <Tabs defaultValue="mrs" className="space-y-4">
      <TabsList>
        <TabsTrigger value="mrs">MRs</TabsTrigger>
        <TabsTrigger value="commissions">Commissions</TabsTrigger>
        <TabsTrigger value="settings">Settings</TabsTrigger>
      </TabsList>
      <TabsContent value="mrs"><SAMrReview /></TabsContent>
      <TabsContent value="commissions"><SAMrCommissions canManage={canManage} /></TabsContent>
      <TabsContent value="settings">
        {canManage
          ? <SAMrCommissionSettings canManage />
          : <p className="text-sm text-muted-foreground">You need the "Approve / Reject MRs" permission to see or change these settings.</p>}
      </TabsContent>
    </Tabs>
  );
};

export default SAMrProgram;
