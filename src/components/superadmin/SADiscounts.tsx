import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Percent, Plus, Receipt } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { formatIstDate } from "@/lib/istDate";
import {
  discountErrorMessage, saListRedemptions, setDiscountCampaignActive, setReferralDiscountSettings, upsertDiscountCampaign,
  type BillingPeriod, type CampaignInput, type DiscountCampaign, type PlanTier,
} from "@/lib/referralsDiscounts/api";
import {
  campaignToForm, describePeriods, describeTiers, emptyCampaignForm, formatDiscountValue, previewFromForm,
  SETTING_LIMITS, validateCampaignForm, validateSettingInput, type CampaignErrors, type CampaignForm,
} from "@/lib/referralsDiscounts/campaignForm";
import { loadReferralDiscountSettings, SETTING_DEFAULTS } from "@/lib/referralsDiscounts/settings";

const DISCOUNT_KEYS = ["discount_max_percent", "discount_min_charge"] as const;
type DKey = (typeof DISCOUNT_KEYS)[number];
const DHELP: Record<DKey, string> = {
  discount_max_percent: "No single payment can be discounted by more than this share of the list price.",
  discount_min_charge: "A discounted payment never drops below this amount.",
};

const rupees = (n: number) => `₹${Number(n).toLocaleString("en-IN")}`;

const SettingsCard = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("discounts.manage");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sa-referral-settings"], queryFn: loadReferralDiscountSettings });
  const saved = q.data ?? SETTING_DEFAULTS;
  const [draft, setDraft] = useState<Partial<Record<DKey, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<DKey, string>>>({});
  const value = (k: DKey) => draft[k] ?? String(saved[k]);
  const dirty = DISCOUNT_KEYS.filter((k) => draft[k] !== undefined && draft[k]!.trim() !== String(saved[k]));

  const save = useMutation({
    mutationFn: (c: Parameters<typeof setReferralDiscountSettings>[0]) => setReferralDiscountSettings(c),
    onSuccess: () => {
      setDraft({});
      qc.invalidateQueries({ queryKey: ["sa-referral-settings"] });
      toast({ title: "Settings saved" });
    },
    onError: (e: Error) => toast({ title: "Failed to save", description: discountErrorMessage(e.message), variant: "destructive" }),
  });

  const onSave = () => {
    const errs: Partial<Record<DKey, string>> = {};
    const changes: Record<string, number> = {};
    for (const k of dirty) {
      const err = validateSettingInput(k, value(k));
      if (err) errs[k] = err;
      else changes[k] = Number(value(k).trim());
    }
    setErrors(errs);
    if (Object.keys(errs).length === 0 && Object.keys(changes).length > 0) save.mutate(changes);
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-base flex items-center gap-2"><Percent className="h-4 w-4 text-royal" /> Discount safety limits</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {DISCOUNT_KEYS.map((k) => (
            <div key={k} className="space-y-1.5">
              <label htmlFor={k} className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{SETTING_LIMITS[k].label}</label>
              <Input id={k} inputMode="numeric" value={value(k)} disabled={!canManage || q.isLoading}
                onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} aria-invalid={!!errors[k]} />
              <p className={`text-xs ${errors[k] ? "text-destructive" : "text-muted-foreground"}`}>
                {errors[k] ?? `${DHELP[k]} (${SETTING_LIMITS[k].min} to ${SETTING_LIMITS[k].max})`}
              </p>
            </div>
          ))}
        </div>
        {canManage && <Button size="sm" onClick={onSave} disabled={save.isPending || dirty.length === 0}>{save.isPending ? "Saving…" : "Save settings"}</Button>}
      </CardContent>
    </Card>
  );
};

const Field = ({ label, error, children, htmlFor }: { label: string; error?: string; children: React.ReactNode; htmlFor?: string }) => (
  <div className="space-y-1.5">
    <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
    {children}
    {error && <p className="text-xs text-destructive">{error}</p>}
  </div>
);

const CampaignDialog = ({ open, editing, onClose }: { open: boolean; editing: DiscountCampaign | null; onClose: () => void }) => {
  const qc = useQueryClient();
  const [form, setForm] = useState<CampaignForm>(() => (editing ? campaignToForm(editing) : emptyCampaignForm()));
  const [errors, setErrors] = useState<CampaignErrors>({});
  const set = <K extends keyof CampaignForm>(k: K, v: CampaignForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = <T extends string>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = useMutation({
    mutationFn: ({ data }: { data: CampaignInput }) =>
      upsertDiscountCampaign(editing?.id ?? null, editing ? { ...data, active: editing.active } : data),
    onSuccess: () => {
      toast({ title: editing ? "Campaign updated" : "Campaign created" });
      qc.invalidateQueries({ queryKey: ["sa-discount-campaigns"] });
      qc.invalidateQueries({ queryKey: ["sa-discount-redemptions"] });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Could not save", description: discountErrorMessage(e.message), variant: "destructive" }),
  });

  const submit = () => {
    const r = validateCampaignForm(form);
    if ("errors" in r) return setErrors(r.errors);
    setErrors({});
    save.mutate({ data: r.data });
  };
  const preview = previewFromForm(form);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit campaign" : "New campaign"}</DialogTitle>
          <DialogDescription>Times are in Indian time (IST). Prices are decided on the server; this only sets the rules.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={errors.name} htmlFor="c-name">
            <Input id="c-name" value={form.name} maxLength={80} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Type" htmlFor="c-kind">
            <Select value={form.kind} onValueChange={(v) => set("kind", v as CampaignForm["kind"])}>
              <SelectTrigger id="c-kind"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="coupon">Coupon (doctor types a code)</SelectItem>
                <SelectItem value="auto">Automatic sale</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {form.kind === "coupon" && (
            <Field label="Code" error={errors.code} htmlFor="c-code">
              <Input id="c-code" value={form.code} maxLength={20} autoCapitalize="characters"
                onChange={(e) => set("code", e.target.value.toUpperCase())} placeholder="WINTER20" />
            </Field>
          )}
          <Field label="Discount" error={errors.value} htmlFor="c-value">
            <div className="flex gap-2">
              <Select value={form.discountType} onValueChange={(v) => set("discountType", v as CampaignForm["discountType"])}>
                <SelectTrigger className="w-28" aria-label="Discount type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="percent">Percent</SelectItem>
                  <SelectItem value="fixed">Fixed {"₹"}</SelectItem>
                </SelectContent>
              </Select>
              <Input id="c-value" inputMode="decimal" value={form.value} onChange={(e) => set("value", e.target.value)} />
            </div>
          </Field>
          <Field label="Plans" error={errors.tiers}>
            <div className="flex gap-4 pt-1">
              {(["pro", "premium"] as PlanTier[]).map((t) => (
                <label key={t} className="flex items-center gap-2 text-sm capitalize">
                  <Checkbox checked={form.tiers.includes(t)} onCheckedChange={() => set("tiers", toggle(form.tiers, t))} /> {t}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Billing periods" error={errors.periods}>
            <div className="flex gap-4 pt-1">
              {(["monthly", "annual"] as BillingPeriod[]).map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm capitalize">
                  <Checkbox checked={form.periods.includes(p)} onCheckedChange={() => set("periods", toggle(form.periods, p))} /> {p}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Starts (IST)" error={errors.startsAt} htmlFor="c-start">
            <Input id="c-start" type="datetime-local" value={form.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
          </Field>
          <Field label="Ends (IST, optional)" error={errors.endsAt} htmlFor="c-end">
            <Input id="c-end" type="datetime-local" value={form.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
          </Field>
          <Field label="Max redemptions (blank = unlimited)" error={errors.maxRedemptions} htmlFor="c-max">
            <Input id="c-max" inputMode="numeric" value={form.maxRedemptions} onChange={(e) => set("maxRedemptions", e.target.value)} />
          </Field>
          <Field label="Per doctor limit (blank = unlimited)" error={errors.perDoctorLimit} htmlFor="c-per">
            <Input id="c-per" inputMode="numeric" value={form.perDoctorLimit} onChange={(e) => set("perDoctorLimit", e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Switch checked={form.newDoctorsOnly} onCheckedChange={(v) => set("newDoctorsOnly", v)} aria-label="New doctors only" />
            New doctors only (no earlier paid plan payment)
          </label>
          {form.kind === "auto" && (
            <div className="sm:col-span-2">
              <Field label={`Banner text for the pricing page (${form.banner.trim().length}/140, optional)`} error={errors.banner} htmlFor="c-banner">
                <Input id="c-banner" value={form.banner} onChange={(e) => set("banner", e.target.value)} />
              </Field>
            </div>
          )}
        </div>
        <p className="rounded-md bg-muted/50 p-3 text-sm">
          {preview ? <><span className="text-muted-foreground">Preview: </span><strong>{preview}</strong></> : <span className="text-muted-foreground">Fill in the discount to see a preview.</span>}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending}>{save.isPending ? "Saving…" : editing ? "Save changes" : "Create campaign"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const RedemptionsDialog = ({ campaign, onClose }: { campaign: DiscountCampaign | null; onClose: () => void }) => {
  const q = useQuery({
    queryKey: ["sa-discount-redemptions", campaign?.id],
    queryFn: () => saListRedemptions(campaign!.id),
    enabled: !!campaign,
  });
  const rows = q.data?.rows ?? [];
  return (
    <Dialog open={!!campaign} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Redemptions: {campaign?.name}</DialogTitle>
          <DialogDescription>Latest 200. Released rows were given back (abandoned order or refund).</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <p className="text-sm text-muted-foreground py-4 text-center">Loading…</p>
          : q.error ? <p className="text-sm text-destructive py-4 text-center">Could not load redemptions.</p>
          : rows.length === 0 ? <p className="text-sm text-muted-foreground py-4 text-center">No one has used this yet.</p>
          : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader><TableRow><TableHead>Doctor</TableHead><TableHead>Discount</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.doctor_name ?? "—"}</TableCell><TableCell>{rupees(r.amount_off)}</TableCell>
                        <TableCell className="capitalize">{r.status}</TableCell><TableCell>{formatIstDate(r.created_at)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="md:hidden space-y-2">
                {rows.map((r) => (
                  <Card key={r.id}><CardContent className="p-3 text-sm flex justify-between gap-2">
                    <div><p className="font-medium">{r.doctor_name ?? "—"}</p><p className="text-xs text-muted-foreground capitalize">{r.status} · {formatIstDate(r.created_at)}</p></div>
                    <p className="font-semibold">{rupees(r.amount_off)}</p>
                  </CardContent></Card>
                ))}
              </div>
            </>
          )}
      </DialogContent>
    </Dialog>
  );
};

const campaignWindow = (c: DiscountCampaign) =>
  `${formatIstDate(c.starts_at)} – ${c.ends_at ? formatIstDate(c.ends_at) : "no end"}`;

const SADiscounts = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("discounts.manage");
  const qc = useQueryClient();

  const campaigns = useQuery({
    queryKey: ["sa-discount-campaigns"],
    queryFn: async () => {
      // discount_campaigns is not in the generated types until the migration is applied.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).from("discount_campaigns").select("*").order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as DiscountCampaign[];
    },
  });
  const counts = useQuery({ queryKey: ["sa-discount-redemptions", "all"], queryFn: () => saListRedemptions(null) });

  const [editing, setEditing] = useState<DiscountCampaign | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogKey, setDialogKey] = useState(0);
  const [viewing, setViewing] = useState<DiscountCampaign | null>(null);

  const toggleActive = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => setDiscountCampaignActive(id, active),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sa-discount-campaigns"] }),
    onError: (e: Error) => toast({ title: "Could not change the campaign", description: discountErrorMessage(e.message), variant: "destructive" }),
  });

  const list = useMemo(() => campaigns.data ?? [], [campaigns.data]);
  const stat = (id: string) => counts.data?.counts?.[id] ?? { used: 0, off: 0 };
  const usage = (c: DiscountCampaign) => `${stat(c.id).used} / ${c.max_redemptions ?? "∞"}`;
  const summary = useMemo(() => `${list.filter((c) => c.active).length} active of ${list.length}`, [list]);

  const openDialog = (c: DiscountCampaign | null) => {
    setEditing(c);
    setDialogKey((k) => k + 1);
    setDialogOpen(true);
  };

  const rowActions = (c: DiscountCampaign) => (
    <div className="flex items-center gap-2 justify-end">
      <Button size="sm" variant="outline" onClick={() => setViewing(c)}><Receipt className="h-3.5 w-3.5 mr-1" /> Uses</Button>
      {canManage && <Button size="sm" variant="outline" onClick={() => openDialog(c)}><Pencil className="h-3.5 w-3.5 mr-1" /> Edit</Button>}
    </div>
  );

  const activeSwitch = (c: DiscountCampaign) => (
    <Switch checked={c.active} disabled={!canManage || toggleActive.isPending}
      onCheckedChange={(v) => toggleActive.mutate({ id: c.id, active: v })} aria-label={`${c.name} active`} />
  );

  return (
    <div className="space-y-6">
      <SettingsCard />
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Coupons and sales</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">{summary}. A payment gets only the single biggest discount.</p>
          </div>
          {canManage && <Button size="sm" onClick={() => openDialog(null)}><Plus className="h-4 w-4 mr-1" /> New campaign</Button>}
        </CardHeader>
        <CardContent>
          {campaigns.isLoading ? <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>
            : campaigns.error ? <p className="text-sm text-destructive py-6 text-center">Could not load campaigns.</p>
            : list.length === 0 ? <p className="text-sm text-muted-foreground py-6 text-center">No campaigns yet.</p>
            : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Code</TableHead><TableHead>Discount</TableHead>
                        <TableHead>Plans</TableHead><TableHead>Window</TableHead><TableHead>Used</TableHead><TableHead>Active</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {list.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium">{c.name}</TableCell>
                          <TableCell><Badge variant="outline">{c.kind === "coupon" ? "Coupon" : "Automatic sale"}</Badge></TableCell>
                          <TableCell className="font-mono text-xs">{c.code ?? "—"}</TableCell>
                          <TableCell>{formatDiscountValue(c.discount_type, Number(c.value))}</TableCell>
                          <TableCell className="text-xs">{describeTiers(c.tiers)}<br />{describePeriods(c.periods)}</TableCell>
                          <TableCell className="text-xs whitespace-nowrap">{campaignWindow(c)}</TableCell>
                          <TableCell className="text-sm">{usage(c)}<br /><span className="text-xs text-muted-foreground">{rupees(stat(c.id).off)} given</span></TableCell>
                          <TableCell>{activeSwitch(c)}</TableCell>
                          <TableCell>{rowActions(c)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="md:hidden space-y-2">
                  {list.map((c) => (
                    <Card key={c.id}>
                      <CardContent className="p-3 space-y-2 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-medium">{c.name}</p>
                            <p className="text-xs text-muted-foreground">{c.kind === "coupon" ? `Coupon ${c.code}` : "Automatic sale"}</p>
                          </div>
                          {activeSwitch(c)}
                        </div>
                        <p><strong>{formatDiscountValue(c.discount_type, Number(c.value))}</strong> off {describeTiers(c.tiers)}, {describePeriods(c.periods)}</p>
                        <p className="text-xs text-muted-foreground">{campaignWindow(c)} · used {usage(c)} · {rupees(stat(c.id).off)} given</p>
                        {rowActions(c)}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </>
            )}
        </CardContent>
      </Card>

      {dialogOpen && <CampaignDialog key={dialogKey} open editing={editing} onClose={() => setDialogOpen(false)} />}
      <RedemptionsDialog campaign={viewing} onClose={() => setViewing(null)} />
    </div>
  );
};

export default SADiscounts;
