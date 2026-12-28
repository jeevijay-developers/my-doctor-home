import { useEffect, useState } from "react";
import { Database } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { fetchDrugSourceStatus, type DrugSourceStatus } from "@/lib/rx/drugMaster";

const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-");
  return y && m && day ? `${day}/${m}/${y}` : d;
};

/** Read-only: which drug list release is loaded and its counts. Imports run from the CLI tool, never from here. */
const SAErxDrugSourceCard = () => {
  const { isOwner } = useSuperAdminAccess();
  const [sources, setSources] = useState<DrugSourceStatus[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    // Like the rules card: only the platform owner reads these tables.
    if (!isOwner) return;
    let live = true;
    (async () => {
      try {
        const r = await fetchDrugSourceStatus();
        if (live) setSources(r.sources);
      } catch {
        if (live) setError(true);
      }
    })();
    return () => { live = false; };
  }, [isOwner]);

  return (
    <Card className="border-royal/30">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Database className="h-4 w-4 text-royal" />
          Drug list releases
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Imports run from the CLI tool (see tools/drug-import), not from this screen.
        </p>
        {!isOwner && <p role="status" className="text-sm text-muted-foreground">Only the platform owner can see the drug list releases.</p>}
        {isOwner && error && <p role="alert" className="text-sm text-destructive">Could not load the drug list releases.</p>}
        {isOwner && !error && sources === null && <p className="text-sm text-muted-foreground" aria-live="polite">Loading releases...</p>}
        {isOwner && sources?.length === 0 && <p className="text-sm text-muted-foreground">No release has been loaded yet.</p>}
        {isOwner && sources && sources.length > 0 && (
          <ul className="space-y-2" aria-label="Loaded drug list releases">
            {sources.map((s) => (
              <li key={s.source} className="rounded-md border p-3 text-sm space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{s.source}</span>
                  <span>Release {fmtDate(s.release)}</span>
                  <Badge variant={s.finished ? "secondary" : "outline"}>{s.finished ? "Finished" : "Not finished"}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.activeRows === null ? "Active rows unknown" : `${s.activeRows.toLocaleString("en-US")} active rows`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {s.inserted} inserted, {s.updated} updated, {s.skipped} skipped, {s.rejected} rejected, {s.deactivated} deactivated
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};

export default SAErxDrugSourceCard;
