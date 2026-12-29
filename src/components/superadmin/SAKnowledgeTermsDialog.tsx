import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { kbRpc, listTerms, todayIst, type KbTerm } from "@/lib/rx/kbAdmin";
import { supabase } from "@/integrations/supabase/client";

type Props = { conditionId: string; label: string; canEdit: boolean; onClose: () => void };

/** The words a doctor may type for one condition. Each is approved and switched on like a row. */
const SAKnowledgeTermsDialog = ({ conditionId, label, canEdit, onClose }: Props) => {
  const [terms, setTerms] = useState<KbTerm[]>([]);
  const [term, setTerm] = useState("");
  const [lang, setLang] = useState("en");
  const [reviewer, setReviewer] = useState("");
  const [typed, setTyped] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setTerms(await listTerms(conditionId)), [conditionId]);
  useEffect(() => { load().catch((e: Error) => setError(e.message)); }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await work(); await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const approve = (t: KbTerm) => run(async () => {
    // A new release can change the condition's text while this window is open; the wording was judged against it.
    const { data } = await supabase.from("kb_conditions").select("label").eq("id", conditionId).maybeSingle();
    if (data?.label !== label) throw new Error("The condition changed since you opened it. Close and open it again.");
    await kbRpc("kb_approve_term", { _id: t.id, _reviewer: reviewer.trim(), _on: todayIst() });
  });

  const tryIt = async () => {
    setError("");
    try {
      const hits = await kbRpc<{ condition_id: string; matched_term: string; how: string }[]>("kb_match_conditions", { _doctor: null, _typed: typed });
      const mine = (hits ?? []).find((h) => h.condition_id === conditionId);
      setPreview(mine ? `Matches this condition (${mine.how}: ${mine.matched_term})` : "Does not match this condition (only approved, live wording counts)");
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Wording for {label}</DialogTitle>
          <DialogDescription>English, Hindi or romanised Hindi. Only approved, switched-on wording is matched.</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {canEdit && <Input aria-label="Your name for approvals" placeholder="Your name (needed to approve)" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />}
        <ul className="space-y-1">
          {terms.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{t.term} <span className="text-xs text-muted-foreground">({t.lang}, {t.enabled ? "live" : t.reviewed_on ? "approved, off" : "not approved"})</span></span>
              {canEdit && (
                <span className="flex gap-1">
                  {!t.reviewed_on && <Button size="sm" variant="outline" disabled={busy || !reviewer.trim()} onClick={() => void approve(t)}>Approve</Button>}
                  {t.reviewed_on && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => kbRpc("kb_set_term_enabled", { _id: t.id, _enabled: !t.enabled }))}>
                      {t.enabled ? "Switch off" : "Switch on"}
                    </Button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="flex gap-2">
            <Input aria-label="New wording" placeholder="Add wording" maxLength={120} value={term} onChange={(e) => setTerm(e.target.value)} />
            <select aria-label="Language" className="rounded-md border border-input bg-background px-2 text-sm" value={lang} onChange={(e) => setLang(e.target.value)}>
              <option value="en">en</option><option value="hi">hi</option><option value="hi-Latn">hi-Latn</option>
            </select>
            <Button disabled={busy || term.trim().length < 2} onClick={() => void run(async () => { await kbRpc("kb_add_term", { _condition_id: conditionId, _term: term.trim(), _lang: lang }); setTerm(""); })}>Add</Button>
          </div>
        )}
        <div className="flex gap-2 border-t pt-3">
          <Input aria-label="Try a diagnosis" placeholder="Try what a doctor might type" value={typed} onChange={(e) => { setTyped(e.target.value); setPreview(null); }} />
          <Button variant="outline" onClick={() => void tryIt()}>Try</Button>
        </div>
        {preview && <p className="text-sm" role="status">{preview}</p>}
      </DialogContent>
    </Dialog>
  );
};

export default SAKnowledgeTermsDialog;
