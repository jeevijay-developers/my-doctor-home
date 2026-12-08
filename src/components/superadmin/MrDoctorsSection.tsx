import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { fetchMrDoctors, type MrDoctorRow } from "@/lib/mrAdminApi";
import MrReassignDialog from "./MrReassignDialog";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });

const statusLabel = (d: MrDoctorRow) => {
  if (!d.onboarded) return "Not onboarded";
  const tier = d.planTier && d.planTier !== "free" ? d.planTier : "free";
  return `${tier} · ${d.planStatus ?? "—"}`;
};

// The doctors linked to one MR, each with a Reassign action (mr.manage).
const MrDoctorsSection = ({ mrId, canManage, refreshKey, onChanged }: {
  mrId: string; canManage: boolean; refreshKey?: number; onChanged?: () => void;
}) => {
  const [rows, setRows] = useState<MrDoctorRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await fetchMrDoctors(mrId));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      toast({ title: "Couldn't load this MR's doctors", description: (e as Error).message, variant: "destructive" });
    }
  }, [mrId]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const action = (d: MrDoctorRow) =>
    canManage ? <Button size="sm" variant="outline" onClick={() => setMoving({ id: d.doctorId, name: d.fullName })}>Reassign</Button> : null;

  return (
    <div className="space-y-2">
      <h3 className="font-heading text-sm font-semibold text-primary">Doctors{rows ? ` (${rows.length})` : ""}</h3>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No doctors are linked to this MR.</p>}

      {rows && rows.length > 0 && (
        <>
          <Card className="hidden md:block">
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="bg-secondary text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="p-3 text-left">Doctor</th>
                    <th className="p-3 text-left">City</th>
                    <th className="p-3 text-left">Status</th>
                    <th className="p-3 text-left">Signed up</th>
                    <th className="p-3 text-left">{canManage ? "Actions" : ""}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.doctorId} className="border-t">
                      <td className="p-3 font-medium">
                        <Link to={`/superadmin/doctors/${d.doctorId}`} className="text-primary hover:underline">{d.fullName}</Link>
                        {d.clinicName && <div className="text-xs font-normal text-muted-foreground">{d.clinicName}</div>}
                      </td>
                      <td className="p-3">{d.city || "—"}</td>
                      <td className="p-3"><Badge variant="outline" className="capitalize">{statusLabel(d)}</Badge></td>
                      <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">{day(d.signedUpAt)}</td>
                      <td className="p-3">{action(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <div className="space-y-2 md:hidden">
            {rows.map((d) => (
              <Card key={d.doctorId}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link to={`/superadmin/doctors/${d.doctorId}`} className="block truncate font-medium text-primary hover:underline">{d.fullName}</Link>
                      <div className="text-xs text-muted-foreground">{d.city || "—"} · joined {day(d.signedUpAt)}</div>
                    </div>
                    <Badge variant="outline" className="shrink-0 capitalize">{statusLabel(d)}</Badge>
                  </div>
                  {action(d)}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      <MrReassignDialog
        doctor={moving}
        currentMrId={mrId}
        onClose={() => setMoving(null)}
        onDone={() => { setMoving(null); load(); onChanged?.(); }}
      />
    </div>
  );
};

export default MrDoctorsSection;
