import { useCallback, useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import {
  PARAMS_EXAMPLES,
  RULE_KINDS,
  RULE_SEVERITIES,
  listRules,
  markReviewed,
  parseParams,
  saveRule,
  setEnabled,
  type ErxRule,
  type RuleKind,
  type RuleSeverity,
} from "@/lib/rx/rulesAdmin";

const NOTE = "Rules are clinical content. Enable only after a clinician has reviewed them.";
const selectClass = "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-");
  return y && m && day ? `${day}/${m}/${y}` : d;
};

const SAErxRulesCard = () => {
  const { can, isOwner } = useSuperAdminAccess();
  const canManage = can("flags.manage");

  const [rules, setRules] = useState<ErxRule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [reviewing, setReviewing] = useState<ErxRule | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [reviewDate, setReviewDate] = useState(istToday());
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSaving, setReviewSaving] = useState(false);

  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<RuleKind>("schedule_policy");
  const [name, setName] = useState("");
  const [severity, setSeverity] = useState<RuleSeverity>("warn");
  const [source, setSource] = useState("");
  const [paramsText, setParamsText] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addSaving, setAddSaving] = useState(false);

  const load = useCallback(async () => {
    const r = await listRules();
    if (!r.ok) {
      setLoadError(r.error ?? null);
      return;
    }
    setLoadError(null);
    setRules(r.data ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    // Only the platform owner can read erx_rules (RLS); a Team member would get an empty list.
    if (isOwner) load();
  }, [load, isOwner]);

  const onToggle = async (rule: ErxRule, on: boolean) => {
    if (busyId) return;
    setBusyId(rule.id);
    setError(null);
    const r = await setEnabled(rule.id, on);
    setBusyId(null);
    if (!r.ok) {
      setError(`${rule.name}: ${r.error ?? ""}`);
      toast({ title: "Could not change the rule", description: r.error, variant: "destructive" });
      return;
    }
    toast({ title: on ? "Rule enabled" : "Rule disabled" });
    await load();
  };

  const openReview = (rule: ErxRule) => {
    setReviewing(rule);
    setReviewer("");
    setReviewDate(istToday());
    setReviewError(null);
  };

  const submitReview = async () => {
    if (!reviewing || reviewSaving) return;
    setReviewSaving(true);
    setReviewError(null);
    const r = await markReviewed(reviewing.id, reviewer, reviewDate);
    setReviewSaving(false);
    if (!r.ok) {
      setReviewError(r.error ?? null);
      return;
    }
    toast({ title: "Marked as reviewed" });
    setError(null);
    setReviewing(null);
    await load();
  };

  const openAdd = () => {
    setAdding(true);
    setKind("schedule_policy");
    setName("");
    setSeverity("warn");
    setSource("");
    setParamsText("");
    setAddError(null);
  };

  const submitAdd = async () => {
    if (addSaving) return;
    const parsed = parseParams(paramsText);
    if (!parsed.ok) {
      setAddError(parsed.error ?? null);
      return;
    }
    setAddSaving(true);
    setAddError(null);
    const r = await saveRule({ kind, name, params: parsed.value ?? {}, severity, source });
    setAddSaving(false);
    if (!r.ok) {
      setAddError(r.error ?? null);
      return;
    }
    toast({ title: "Rule added", description: "It is off and unreviewed until a clinician has reviewed it." });
    setError(null);
    setAdding(false);
    await load();
  };

  const unreviewed = rules.filter((r) => !r.reviewed_by).length;

  const paramsText_ = (r: ErxRule) => JSON.stringify(r.params ?? {}, null, 2);

  const details = (r: ErxRule) => (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">Rule details</summary>
      <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-muted p-2" aria-label={`Parameters of ${r.name}`}>{paramsText_(r)}</pre>
      {r.notes && <p className="mt-1">Notes: {r.notes}</p>}
    </details>
  );

  const reviewCell = (r: ErxRule) =>
    r.reviewed_by && r.reviewed_on ? (
      <span className="text-xs">Reviewed by {r.reviewed_by} on {fmtDate(r.reviewed_on)}</span>
    ) : (
      <Badge variant="outline" className="border-warning text-warning">Unreviewed</Badge>
    );

  const actions = (r: ErxRule) => (
    <div className="flex items-center gap-3">
      <Switch
        checked={r.enabled}
        disabled={!canManage || !isOwner || busyId !== null}
        onCheckedChange={(v) => onToggle(r, v)}
        aria-label={`Enable ${r.name}`}
      />
      <Button size="sm" variant="outline" disabled={!canManage || !isOwner} onClick={() => openReview(r)}>
        Mark reviewed
      </Button>
    </div>
  );

  return (
    <Card className="border-royal/30">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-royal" />
          Prescribing safety rules
        </CardTitle>
        <Button size="sm" onClick={openAdd} disabled={!canManage || !isOwner}>Add rule</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <p role="note" className="text-xs rounded-md border border-warning/40 bg-warning/10 p-2">{NOTE}</p>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {!isOwner ? "" : loaded ? `${rules.length} rules, ${unreviewed} unreviewed.` : loadError ? "" : "Loading rules..."}
        </p>
        {loadError && <p role="alert" className="text-xs text-destructive">{loadError}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

        {!isOwner && <p role="status" className="text-sm text-muted-foreground">Only the platform owner can see and change the safety rules.</p>}
        {loaded && rules.length === 0 && <p className="text-sm text-muted-foreground">No rules yet.</p>}

        {rules.length > 0 && (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2">Kind</th>
                    <th className="pr-2">Name</th>
                    <th className="pr-2">Severity</th>
                    <th className="pr-2">Review</th>
                    <th className="pr-2">Source</th>
                    <th>Enabled</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="border-t align-top">
                      <td className="py-2 pr-2">{r.kind}</td>
                      <td className="pr-2">{r.name}{details(r)}</td>
                      <td className="pr-2">{r.severity}</td>
                      <td className="pr-2">{reviewCell(r)}</td>
                      <td className="pr-2 max-w-xs text-xs text-muted-foreground">{r.source}</td>
                      <td>{actions(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="md:hidden space-y-2">
              {rules.map((r) => (
                <Card key={r.id}>
                  <CardContent className="p-3 space-y-2">
                    <div className="text-sm font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">{r.kind} · {r.severity}</div>
                    <div>{reviewCell(r)}</div>
                    <div className="text-xs text-muted-foreground">{r.source}</div>
                    {details(r)}
                    {actions(r)}
                  </CardContent>
                </Card>
              ))}
            </div>
          </>
        )}
      </CardContent>

      <Dialog open={reviewing !== null} onOpenChange={(o) => !o && !reviewSaving && setReviewing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark reviewed</DialogTitle>
            <DialogDescription>{reviewing?.name}. Record who reviewed this rule and when.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {reviewing && (
              <div className="space-y-1">
                <p className="text-xs font-medium">What this rule says ({reviewing.kind}, {reviewing.severity})</p>
                <pre data-testid="review-params" className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{paramsText_(reviewing)}</pre>
                {reviewing.notes && <p className="text-xs">Notes: {reviewing.notes}</p>}
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="rule-reviewer">Reviewer name</Label>
              <Input id="rule-reviewer" value={reviewer} maxLength={120} onChange={(e) => setReviewer(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-review-date">Review date</Label>
              <Input id="rule-review-date" type="date" max={istToday()} value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} />
            </div>
            {reviewError && <p role="alert" className="text-xs text-destructive">{reviewError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewing(null)} disabled={reviewSaving}>Cancel</Button>
            <Button onClick={submitReview} disabled={reviewSaving || !reviewer.trim() || !reviewDate}>Save review</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={adding} onOpenChange={(o) => !o && !addSaving && setAdding(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add rule</DialogTitle>
            <DialogDescription>A new rule starts off and unreviewed. {NOTE}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="rule-kind">Kind</Label>
              <select id="rule-kind" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as RuleKind)}>
                {RULE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-name">Name</Label>
              <Input id="rule-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-severity">Severity</Label>
              <select id="rule-severity" className={selectClass} value={severity} onChange={(e) => setSeverity(e.target.value as RuleSeverity)}>
                {RULE_SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-source">Source</Label>
              <Input id="rule-source" value={source} maxLength={500} onChange={(e) => setSource(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-params">Parameters (JSON)</Label>
              <Textarea id="rule-params" rows={4} value={paramsText} onChange={(e) => setParamsText(e.target.value)} />
              <p className="text-xs text-muted-foreground">Example: <code>{PARAMS_EXAMPLES[kind]}</code></p>
            </div>
            {addError && <p role="alert" className="text-xs text-destructive">{addError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)} disabled={addSaving}>Cancel</Button>
            <Button onClick={submitAdd} disabled={addSaving || !name.trim() || !source.trim() || !paramsText.trim()}>Add rule</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default SAErxRulesCard;
