import { useCallback, useEffect, useState } from "react";
import { FileUp } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import PharmacyCatalogImportDialog, { MIGRATION_MODE_BANNER } from "./PharmacyCatalogImportDialog";

const PharmacyCatalogPage = () => {
  const { visible, loading } = usePharmacyAccess();
  const { profile, isStaff, can } = useProfile();
  const [importOpen, setImportOpen] = useState(false);
  const [migrationMode, setMigrationMode] = useState(false);
  // Bumped after an import so the (future) catalog list can refetch.
  const [, setRefreshKey] = useState(0);

  const loadMigrationMode = useCallback(async () => {
    const { data } = await supabase.from("pharmacy_settings" as any).select("migration_mode").maybeSingle();
    setMigrationMode((data as { migration_mode?: boolean } | null)?.migration_mode === true);
  }, []);

  useEffect(() => {
    if (visible && profile) void loadMigrationMode();
  }, [visible, profile, loadMigrationMode]);

  if (loading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <h1 className="font-heading font-bold text-xl text-primary">Catalog</h1>
        <p className="text-sm text-muted-foreground mt-1">The Pharmacy module is not available on your plan or account.</p>
      </div>
    );
  }

  const canImport = !isStaff || can("pharmacy.manage");

  return (
    <div className="p-6 space-y-4">
      {migrationMode && (
        <div role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
          {MIGRATION_MODE_BANNER}
        </div>
      )}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-heading font-bold text-xl text-primary">Catalog</h1>
          <p className="text-sm text-muted-foreground mt-1">Coming soon.</p>
        </div>
        {canImport && (
          <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
            <FileUp className="h-4 w-4 mr-1.5" /> Import from CSV
          </Button>
        )}
      </div>
      {canImport && (
        <PharmacyCatalogImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() => setRefreshKey((k) => k + 1)}
          migrationMode={migrationMode}
          onMigrationModeChange={setMigrationMode}
        />
      )}
    </div>
  );
};
export default PharmacyCatalogPage;
