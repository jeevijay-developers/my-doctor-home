import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Gift, Search } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { formatIstDate } from "@/lib/istDate";
import {
  discountErrorMessage, saListReferrals, saResolveOwedBack, saVoidReferralReward, setReferralDiscountSettings,
  type SAReferralRow,
} from "@/lib/referralsDiscounts/api";
import { rejectReasonText, SETTING_LIMITS, validateSettingInput } from "@/lib/referralsDiscounts/campaignForm";
import { loadReferralDiscountSettings, SETTING_DEFAULTS, type ReferralDiscountSettings } from "@/lib/referralsDiscounts/settings";

const NUM_KEYS = [
  "referral_reward_percent", "referral_referee_percent", "referral_max_rewards_per_year", "referral_reward_expiry_days", "referral_claim_window_days",
] as const;
type NumKey = (typeof NUM_KEYS)[number];

const HELP: Record<NumKey, string> = {
  referral_reward_percent: "Percent off the referrer's next plan payment.",
  referral_referee_percent: "Percent off the invited doctor's first plan payment (0 = no welcome discount).",
  referral_max_rewards_per_year: "Rewards one doctor can earn in 365 days.",
  referral_reward_expiry_days: "How long an unused reward stays valid.",
  referral_claim_window_days: "How long after signing up a referral code can be added.",
};

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-warning/15 text-warning border-warning/30",
  qualified: "bg-success/15 text-success border-success/30",
  rejected: "bg-destructive/10 text-destructive border-destructive/30",
  void: "bg-muted text-muted-foreground border-border",
};
const REWARD_LABEL: Record<string, string> = {
  available: "Available", reserved: "Reserved", used: "Used", void: "Voided", owed_back: "Owed back", settled: "Settled",
};

const StatusBadge = ({ status }: { status: string }) => (
  <Badge variant="outline" className={`capitalize ${STATUS_STYLE[status] ?? ""}`}>{status}</Badge>
);

const rewardLine = (r: SAReferralRow["reward"]) =>
  r ? `${r.percent}% · ${REWARD_LABEL[r.status] ?? r.status} · expires ${formatIstDate(r.expires_at)}` : "No reward";
const welcomeLine = (r: SAReferralRow["welcome"]) =>
  r ? `Welcome ${r.percent}% · ${REWARD_LABEL[r.status] ?? r.status}` : "No welcome discount";

type Action = { kind: "void" | "settle"; row: SAReferralRow } | null;

const SettingsCard = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("referrals.manage");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sa-referral-settings"], queryFn: loadReferralDiscountSettings });
  const saved: ReferralDiscountSettings = q.data ?? SETTING_DEFAULTS;

  const [draft, setDraft] = useState<Partial<Record<NumKey, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<NumKey, string>>>({});
  const [toggleTarget, setToggleTarget] = useState<boolean | null>(null);

  const value = (k: NumKey) => draft[k] ?? String(saved[k]);
  const dirtyKeys = NUM_KEYS.filter((k) => draft[k] !== undefined && draft[k]!.trim() !== String(saved[k]));

  const save = useMutation({
    mutationFn: (changes: Parameters<typeof setReferralDiscountSettings>[0]) => setReferralDiscountSettings(changes),
    onSuccess: () => {
      setDraft({});
      setToggleTarget(null);
      qc.invalidateQueries({ queryKey: ["sa-referral-settings"] });
      toast({ title: "Settings saved" });
    },
    onError: (e: Error) => toast({ title: "Failed to save", description: discountErrorMessage(e.message), variant: "destructive" }),
  });

  const onSave = () => {
    const errs: Partial<Record<NumKey, string>> = {};
    const changes: Record<string, number> = {};
    for (const k of dirtyKeys) {
      const err = validateSettingInput(k, value(k));
      if (err) errs[k] = err;
      else changes[k] = Number(value(k).trim());
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    if (Object.keys(changes).length === 0) return toast({ title: "Nothing to save" });
    save.mutate(changes);
  };

  return (
    <Card className="border-royal/30">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2"><Gift className="h-4 w-4 text-royal" /> Referral programme</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <label htmlFor="referral-enabled" className="text-sm font-medium">Programme on</label>
            <p className="text-xs text-muted-foreground">
              The invited doctor gets a one-time welcome discount on their first plan payment, and when they pay, the referrer earns a one-time discount.
              Currently <strong>{saved.referral_enabled ? "on" : "off"}</strong>.
            </p>
          </div>
          <Switch id="referral-enabled" checked={saved.referral_enabled}
            disabled={!canManage || q.isLoading || save.isPending} onCheckedChange={(v) => setToggleTarget(v)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {NUM_KEYS.map((k) => (
            <div key={k} className="space-y-1.5">
              <label htmlFor={k} className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{SETTING_LIMITS[k].label}</label>
              <Input id={k} inputMode="numeric" value={value(k)} disabled={!canManage || q.isLoading}
                onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} aria-invalid={!!errors[k]} />
              <p className={`text-xs ${errors[k] ? "text-destructive" : "text-muted-foreground"}`}>
                {errors[k] ?? `${HELP[k]} (${SETTING_LIMITS[k].min} to ${SETTING_LIMITS[k].max})`}
              </p>
            </div>
          ))}
        </div>

        {canManage && (
          <Button size="sm" onClick={onSave} disabled={save.isPending || dirtyKeys.length === 0}>
            {save.isPending ? "Saving…" : "Save settings"}
          </Button>
        )}
      </CardContent>

      <AlertDialog open={toggleTarget !== null} onOpenChange={(o) => !o && !save.isPending && setToggleTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{toggleTarget ? "Turn the referral programme on?" : "Turn the referral programme off?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {toggleTarget
                ? "Doctors can add a referral code and referrers earn rewards from now on. This is logged to the Audit Log."
                : "Referral codes can no longer be added, and referred doctors who pay while it is off earn their referrer nothing. Rewards already earned stay usable."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={save.isPending}>Cancel</AlertDialogCancel>
            <Button onClick={() => save.mutate({ referral_enabled: toggleTarget === true })} disabled={save.isPending}
              variant={toggleTarget ? "default" : "destructive"}>
              {save.isPending ? "Saving…" : toggleTarget ? "Turn on" : "Turn off"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

const SAReferrals = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("referrals.manage");
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["sa-referrals"], queryFn: saListReferrals });
  const rows = useMemo(() => list.data?.referrals ?? [], [list.data]);

  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<Action>(null);
  const [reason, setReason] = useState("");

  const owedBack = useMemo(() => rows.filter((r) => r.reward?.status === "owed_back"), [rows]);
  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === "owed_back" ? r.reward?.status !== "owed_back" : status !== "all" && r.status !== status) return false;
      return !s || (r.referrer_name ?? "").toLowerCase().includes(s) || (r.referred_name ?? "").toLowerCase().includes(s);
    });
  }, [rows, status, search]);

  const run = useMutation({
    mutationFn: async (a: NonNullable<Action>) => {
      const id = a.row.reward?.id;
      if (!id) throw new Error("NOT_FOUND");
      if (a.kind === "void") await saVoidReferralReward(id, reason.trim() || undefined);
      else await saResolveOwedBack(id, reason.trim() || undefined);
    },
    onSuccess: (_d, a) => {
      toast({ title: a.kind === "void" ? "Reward voided" : "Marked as settled" });
      setAction(null);
      setReason("");
      qc.invalidateQueries({ queryKey: ["sa-referrals"] });
    },
    onError: (e: Error) => {
      toast({ title: "Could not update the reward", description: e.message.includes("NOT_OWED_BACK") ? "This reward is no longer owed back." : discountErrorMessage(e.message), variant: "destructive" });
      qc.invalidateQueries({ queryKey: ["sa-referrals"] });
    },
  });

  const actionsFor = (r: SAReferralRow) => {
    if (!canManage || !r.reward) return null;
    const st = r.reward.status;
    return (
      <div className="flex gap-2 justify-end">
        {(st === "available" || st === "reserved") && (
          <Button size="sm" variant="outline" onClick={() => { setReason(""); setAction({ kind: "void", row: r }); }}>Void reward</Button>
        )}
        {st === "owed_back" && (
          <Button size="sm" variant="outline" onClick={() => { setReason(""); setAction({ kind: "settle", row: r }); }}>Mark settled</Button>
        )}
      </div>
    );
  };

  const reasonText = (r: SAReferralRow) => (r.reject_reason ? rejectReasonText(r.reject_reason) : "");

  return (
    <div className="space-y-6">
      <SettingsCard />

      {owedBack.length > 0 && (
        <button type="button" onClick={() => setStatus("owed_back")}
          className="w-full flex items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-left text-sm">
          <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
          <span>
            <strong>{owedBack.length} reward{owedBack.length === 1 ? "" : "s"} owed back.</strong>{" "}
            The referred doctor's payment was refunded after the referrer had already used the reward. Settle them once handled.
          </span>
        </button>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Referrals</CardTitle>
          <div className="flex flex-col sm:flex-row gap-2 pt-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search by doctor name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search referrals" />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="sm:w-48" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="qualified">Qualified</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="void">Void</SelectItem>
                <SelectItem value="owed_back">Owed back</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {list.isLoading ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>
          ) : list.error ? (
            <p className="text-sm text-destructive py-6 text-center">Could not load referrals.</p>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">No referrals found.</p>
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Referrer</TableHead><TableHead>Referred</TableHead><TableHead>Status</TableHead>
                      <TableHead>Referrer reward</TableHead><TableHead>Invited doctor</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{r.referrer_name ?? "—"}</TableCell>
                        <TableCell>{r.referred_name ?? "—"}</TableCell>
                        <TableCell>
                          <StatusBadge status={r.status} />
                          {reasonText(r) && <p className="text-xs text-muted-foreground mt-1 max-w-[16rem]">{reasonText(r)}</p>}
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.reward?.status === "owed_back" ? <span className="font-semibold text-warning">{rewardLine(r.reward)}</span> : rewardLine(r.reward)}
                        </TableCell>
                        <TableCell className="text-sm">{welcomeLine(r.welcome)}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{formatIstDate(r.created_at)}</TableCell>
                        <TableCell>{actionsFor(r)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="md:hidden space-y-2">
                {filtered.map((r) => (
                  <Card key={r.id}>
                    <CardContent className="p-3 space-y-2 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-medium">{r.referrer_name ?? "—"}</p>
                          <p className="text-xs text-muted-foreground">referred {r.referred_name ?? "—"} · {formatIstDate(r.created_at)}</p>
                        </div>
                        <StatusBadge status={r.status} />
                      </div>
                      {reasonText(r) && <p className="text-xs text-muted-foreground">{reasonText(r)}</p>}
                      <p className={r.reward?.status === "owed_back" ? "font-semibold text-warning" : ""}>{rewardLine(r.reward)}</p>
                      <p className="text-xs text-muted-foreground">{welcomeLine(r.welcome)}</p>
                      {actionsFor(r)}
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={action !== null} onOpenChange={(o) => !o && !run.isPending && setAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action?.kind === "void" ? "Void this reward?" : "Mark as settled?"}</DialogTitle>
            <DialogDescription>
              {action?.kind === "void"
                ? `${action.row.referrer_name ?? "The referrer"} will lose this ${action.row.reward?.percent}% discount. This is logged to the Audit Log.`
                : "Confirm the amount owed back has been handled outside the app."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="reward-reason" className="text-sm font-medium">{action?.kind === "void" ? "Reason" : "Note"} (optional)</label>
            <Textarea id="reward-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)} disabled={run.isPending}>Cancel</Button>
            <Button variant={action?.kind === "void" ? "destructive" : "default"} disabled={run.isPending}
              onClick={() => action && run.mutate(action)}>
              {run.isPending ? "Saving…" : action?.kind === "void" ? "Void reward" : "Mark settled"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SAReferrals;
