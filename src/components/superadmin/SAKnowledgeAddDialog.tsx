import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { kbRpc, type KbSource } from "@/lib/rx/kbAdmin";

type Props = { sources: KbSource[]; onClose: () => void; onAdded: (rowId: string) => void };

/** A row the reviewer writes from an Indian guideline: always with a citation, and it still needs approval. */
const SAKnowledgeAddDialog = ({ sources, onClose, onAdded }: Props) => {
  const own = sources.filter((s) => s.code !== "who_eeml");
  const [source, setSource] = useState(own[0]?.code ?? "");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ id: string; label: string }[]>([]);
  const [condition, setCondition] = useState<{ id: string; label: string } | null>(null);
  const [medicine, setMedicine] = useState("");
  const [citation, setCitation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const search = async (q: string) => {
    setQuery(q);
    const { data } = await supabase.from("kb_conditions").select("id, label").ilike("label", `%${q.replace(/[%_\\]/g, " ")}%`).order("label").limit(10);
    setFound(data ?? []);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a row from a guideline</DialogTitle>
          <DialogDescription>Type only what the cited document says. The row starts unapproved and off.</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="space-y-1">
          <Label htmlFor="kb-add-source">Source</Label>
          <select id="kb-add-source" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={source} onChange={(e) => setSource(e.target.value)}>
            {own.map((s) => <option key={s.code} value={s.code}>{s.title}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="kb-add-condition">Condition</Label>
          {condition ? (
            <p className="text-sm">{condition.label} <button type="button" className="underline" onClick={() => setCondition(null)}>Change</button></p>
          ) : (
            <>
              <Input id="kb-add-condition" placeholder="Search, or type a new condition" value={query} onChange={(e) => void search(e.target.value)} />
              <ul>{found.map((c) => <li key={c.id}><button type="button" className="text-sm underline" onClick={() => setCondition(c)}>{c.label}</button></li>)}</ul>
              {query.trim().length >= 2 && (
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => {
                  const id = await kbRpc<string>("kb_add_condition", { _source: source, _label: query.trim() });
                  setCondition({ id, label: query.trim() });
                })}>Create "{query.trim()}"</Button>
              )}
            </>
          )}
        </div>
        <div className="space-y-1"><Label htmlFor="kb-add-medicine">Medicine (generic name)</Label><Input id="kb-add-medicine" maxLength={160} value={medicine} onChange={(e) => setMedicine(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="kb-add-citation">Citation (document and page)</Label><Input id="kb-add-citation" maxLength={300} value={citation} onChange={(e) => setCitation(e.target.value)} /></div>
        <Button disabled={busy || !source || !condition || !medicine.trim() || !citation.trim()} onClick={() => void run(async () => {
          onAdded(await kbRpc<string>("kb_save_recommendation", {
            _id: null, _patch: { source, condition_id: condition!.id, medicine: medicine.trim(), citation: citation.trim() },
          }));
        })}>Add row</Button>
      </DialogContent>
    </Dialog>
  );
};

export default SAKnowledgeAddDialog;
