import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import MrReassignDialog from "./MrReassignDialog";

// "Referred by MR" on the doctor detail page, with Reassign / Unlink for mr.manage. Shown only to mr.view.
const SADoctorMrCard = ({ doctorId, doctorName, mrId, canManage, onChanged }: {
  doctorId: string; doctorName: string; mrId: string | null; canManage: boolean; onChanged: () => void;
}) => {
  const [mr, setMr] = useState<{ id: string; full_name: string; mr_code: string | null } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    if (!mrId) { setMr(null); setLoaded(true); return; }
    (async () => {
      const { data } = await (supabase.from("mr_profiles" as any) as any).select("id, full_name, mr_code").eq("id", mrId).maybeSingle();
      if (cancelled) return;
      setMr(data ?? null);
      setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [mrId]);

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="text-sm">
          <span className="text-muted-foreground">Referred by MR: </span>
          {!loaded ? (
            <span className="text-muted-foreground">…</span>
          ) : mrId && mr ? (
            <Link to={`/superadmin/mr-program/${mr.id}`} className="font-medium text-primary hover:underline">
              {mr.full_name}{mr.mr_code ? ` (${mr.mr_code})` : ""}
            </Link>
          ) : mrId ? (
            <span className="font-medium">An MR (details unavailable)</span>
          ) : (
            <span className="font-medium">No MR</span>
          )}
        </div>
        {canManage && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{mrId ? "Reassign / Unlink" : "Assign MR"}</Button>
        )}
      </CardContent>
      <MrReassignDialog
        doctor={open ? { id: doctorId, name: doctorName } : null}
        currentMrId={mrId}
        onClose={() => setOpen(false)}
        onDone={() => { setOpen(false); onChanged(); }}
      />
    </Card>
  );
};

export default SADoctorMrCard;
