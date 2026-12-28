import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { formatIstDate } from "@/lib/istDate";
import { listVersions, type PrescriptionVersion } from "@/lib/rx/issue";

type Props = {
  prescriptionId: string;
  /** The current version: the list is read again when it changes. */
  version: number;
  clinicId: string;
};

type Loaded = { versions: PrescriptionVersion[]; names: Record<string, string>; failed: boolean };

/** Read-only list of the earlier versions of an issued prescription: when each was replaced, by whom and why. */
const VersionHistory = ({ prescriptionId, version, clinicId }: Props) => {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let stale = false;
    setLoaded(null);
    void (async () => {
      const { versions, error } = await listVersions(prescriptionId);
      if (stale) return;
      setLoaded({ versions, names: {}, failed: !!error });
      const staffIds = [...new Set(versions.map((v) => v.changed_by).filter((id): id is string => !!id && id !== clinicId))];
      if (staffIds.length === 0) return;
      // Staff can only read their own row, so a colleague's name may be missing for them.
      const { data } = await supabase.from("staff_members").select("id, staff_name").in("id", staffIds);
      if (stale || !data) return;
      setLoaded({ versions, names: Object.fromEntries(data.map((s) => [s.id, s.staff_name])), failed: false });
    })();
    return () => { stale = true; };
  }, [prescriptionId, version, clinicId]);

  const who = (id: string | null) =>
    id === clinicId ? "Clinic owner" : (id && loaded?.names[id]) || "Clinic staff";

  return (
    <div>
      <Label id="rx-version-history" className="text-xs text-muted-foreground flex items-center gap-1.5">
        <History className="h-3.5 w-3.5" /> Version history
      </Label>
      {loaded && loaded.versions.length > 0 ? (
        <ol aria-labelledby="rx-version-history" className="mt-1.5 space-y-2">
          {loaded.versions.map((v) => (
            <li key={v.id} className="text-sm text-foreground">
              <span className="font-medium">Version {v.version}</span>
              <span className="text-xs text-muted-foreground"> · changed {formatIstDate(v.created_at)} by {who(v.changed_by)}</span>
              <p className="text-xs text-muted-foreground break-words">Reason: {v.reason}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p aria-live="polite" className="text-xs text-muted-foreground mt-1">
          {!loaded ? "Loading…" : loaded.failed ? "Could not load the version history." : "No changes since it was issued."}
        </p>
      )}
    </div>
  );
};

export default VersionHistory;
