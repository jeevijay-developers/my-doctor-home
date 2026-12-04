import { useMemo, useState } from "react";
import { Pencil, Plus, RefreshCw, Search, Stethoscope, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMrInvites, type MrInvite } from "@/hooks/useMrInvites";
import { formatIstDate } from "@/lib/istDate";
import { TIER_LABELS } from "@/lib/planFeatures";
import { INVITE_STATUS_FILTERS, inviteErrorToast, type InviteStatusFilter } from "@/lib/mrInvites";
import InviteDoctorDialog, { type InviteDialogState } from "./InviteDoctorDialog";

const StatusBadge = ({ s }: { s: string }) =>
  s === "expired" ? (
    <Badge variant="secondary" className="bg-muted text-muted-foreground">Expired</Badge>
  ) : (
    <Badge variant="secondary" className="bg-royal/10 text-royal">Invited</Badge>
  );

const MyDoctorsTab = () => {
  const { invites, loading, error, refetch, reinvite, remove } = useMrInvites();
  const [dialog, setDialog] = useState<InviteDialogState>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InviteStatusFilter>("all");
  const [toDelete, setToDelete] = useState<MrInvite | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invites.filter((i) => {
      if (filter !== "all" && i.effective_status !== filter) return false;
      if (!q) return true;
      return [i.doctor_name, i.specialty, i.city, i.clinic_name ?? ""].some((x) => x.toLowerCase().includes(q));
    });
  }, [invites, search, filter]);

  const doReinvite = async (i: MrInvite) => {
    if (busy) return;
    setBusy(true);
    const res = await reinvite(i.id);
    setBusy(false);
    if (res.ok) setDialog({ kind: "share", name: i.doctor_name, phone: res.phone ?? i.phone });
    else toast.error(res.code === "ALREADY_REGISTERED_OR_INVITED" ? "This doctor is already registered/invited." : inviteErrorToast(res.code));
  };

  const doDelete = async () => {
    if (!toDelete || busy) return;
    setBusy(true);
    const res = await remove(toDelete.id);
    setBusy(false);
    setToDelete(null);
    if (res.ok) toast.success("Invite deleted");
    else toast.error(inviteErrorToast(res.code));
  };

  const actions = (i: MrInvite) => (
    <div className="flex items-center justify-end gap-1">
      {i.effective_status === "invited" ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => setDialog({ kind: "edit", invite: i })} aria-label={`Edit ${i.doctor_name}`}>
          <Pencil className="h-4 w-4" />
        </Button>
      ) : (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => doReinvite(i)}>
          <RefreshCw className="mr-1 h-4 w-4" /> Re-invite
        </Button>
      )}
      <Button type="button" variant="ghost" size="sm" onClick={() => setToDelete(i)} aria-label={`Delete ${i.doctor_name}`}>
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-heading text-xl font-bold text-navy">My Doctors</h1>
        <Button type="button" className="bg-royal text-white hover:bg-royal/90" onClick={() => setDialog({ kind: "add" })}>
          <Plus className="mr-1 h-4 w-4" /> Add Doctor
        </Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, specialty or city"
            aria-label="Search doctors" className="h-10 bg-white pl-9" />
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as InviteStatusFilter)}>
          <SelectTrigger className="h-10 bg-white sm:w-44" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            {INVITE_STATUS_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center shadow-sm">
          <p className="text-sm text-destructive">Couldn't load your doctors.</p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : loading ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center text-sm text-muted-foreground shadow-sm">Loading…</div>
      ) : invites.length === 0 ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F0F7FF]">
            <Stethoscope className="h-5 w-5 text-royal" aria-hidden="true" />
          </div>
          <p className="text-sm text-muted-foreground">You haven't added any doctors yet.</p>
          <Button type="button" className="mt-3 bg-royal text-white hover:bg-royal/90" onClick={() => setDialog({ kind: "add" })}>
            <Plus className="mr-1 h-4 w-4" /> Add Doctor
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center text-sm text-muted-foreground shadow-sm">No doctors match your search.</div>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Doctor</TableHead><TableHead>Specialty</TableHead><TableHead>City</TableHead>
                  <TableHead>Suggested plan</TableHead><TableHead>Status</TableHead><TableHead>Added</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="font-medium text-navy">{i.doctor_name}</TableCell>
                    <TableCell>{i.specialty}</TableCell>
                    <TableCell>{i.city}</TableCell>
                    <TableCell>{TIER_LABELS[i.suggested_plan]}</TableCell>
                    <TableCell><StatusBadge s={i.effective_status} /></TableCell>
                    <TableCell>{formatIstDate(i.invited_at)}</TableCell>
                    <TableCell>{actions(i)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="space-y-2 md:hidden">
            {rows.map((i) => (
              <Card key={i.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-heading font-bold text-navy">{i.doctor_name}</div>
                    <div className="text-xs text-muted-foreground">{i.specialty} · {i.city}</div>
                  </div>
                  <StatusBadge s={i.effective_status} />
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{TIER_LABELS[i.suggested_plan]} · Added {formatIstDate(i.invited_at)}</span>
                  {actions(i)}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      <InviteDoctorDialog
        state={dialog}
        onClose={() => setDialog(null)}
        onSaved={(s) => setDialog({ kind: "share", name: s.name, phone: s.phone })}
        onAddAnother={() => setDialog({ kind: "add" })}
      />

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this invite?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete ? `${toDelete.doctor_name} will be removed from your list.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={doDelete} className="bg-destructive text-white hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default MyDoctorsTab;
