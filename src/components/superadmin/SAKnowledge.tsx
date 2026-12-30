import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import {
  KB_FILTERS, KB_PAGE, kbRpc, listRecommendations, loadOverview, type KbFilter, type KbRecommendation, type KbRelease, type KbSource,
} from "@/lib/rx/kbAdmin";
import SAKnowledgeAddDialog from "./SAKnowledgeAddDialog";
import SAKnowledgeRowDialog from "./SAKnowledgeRowDialog";
import SAKnowledgeTermsDialog from "./SAKnowledgeTermsDialog";
import SAKnowledgeUploadDialog from "./SAKnowledgeUploadDialog";

type Overview = { sources: KbSource[]; releases: KbRelease[]; enabled: boolean };

const status = (r: KbRecommendation) => (!r.is_active ? "Retired" : r.enabled ? "Live" : r.reviewed_on ? "Approved, off" : "Needs review");

/** Review of the guideline knowledge base. Everyone with flags.view can look; only the owner can change anything. */
const SAKnowledge = () => {
  const { isOwner } = useSuperAdminAccess();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [coverage, setCoverage] = useState<{ days: number; total: number; matched: number } | null>(null);
  const [filter, setFilter] = useState<KbFilter>("review");
  const [medicine, setMedicine] = useState("");
  const [condition, setCondition] = useState("");
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ rows: KbRecommendation[]; count: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [terms, setTerms] = useState<{ id: string; label: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let live = true;
    loadOverview().then((o) => { if (live) setOverview(o); }).catch((e: Error) => { if (live) setError(e.message); });
    kbRpc<{ days: number; total: number; matched: number }>("kb_coverage").then((c) => { if (live) setCoverage(c); }).catch(() => undefined);
    return () => { live = false; };
  }, [version]);

  useEffect(() => {
    let live = true;
    listRecommendations(filter, medicine, condition, page)
      .then((r) => { if (live) setList(r); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [filter, medicine, condition, page, version]);

  const toggle = async (value: boolean) => {
    setSaving(true);
    setError("");
    try {
      const res = await kbRpc<{ ok: boolean; error?: string }>("set_erx_kb_settings", { _changes: { erx_kb_suggestions_enabled: value } });
      if (!res?.ok) throw new Error(res?.error === "FORBIDDEN" ? "Only the platform owner can do this." : "Could not save.");
      changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const pages = list ? Math.max(1, Math.ceil(list.count / KB_PAGE)) : 1;

  return (
    <div className="space-y-4">
      <h1 className="font-heading text-xl font-semibold">Guideline knowledge</h1>
      {!isOwner && <p className="text-sm text-muted-foreground">You can look. Only the platform owner can change anything here.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Show suggestions to clinics</CardTitle></CardHeader>
          <CardContent className="flex items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">While off, only clinics with a pilot override see them. Only approved, live rows are ever shown.</p>
            <Switch aria-label="Show suggestions to clinics" checked={overview?.enabled ?? false} disabled={!isOwner || !overview || saving} onCheckedChange={toggle} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Coverage</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {coverage ? `${coverage.matched} of ${coverage.total} prescriptions with a diagnosis in the last ${coverage.days} days match a live condition.` : "Not available."}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Sources and releases</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {overview?.sources.map((s) => <p key={s.code}><strong>{s.title}</strong>: {s.licence}. {s.attribution}</p>)}
          {overview?.releases.length === 0 && <p className="text-muted-foreground">No release loaded yet. See tools/kb-import/README.md.</p>}
          {overview?.releases.map((r) => (
            <p key={`${r.source}-${r.release}`} className="text-muted-foreground">
              {r.source} {r.release}: {r.inserted} new, {r.updated} changed, {r.unchanged} unchanged, {r.retired} retired{r.finished_at ? "" : " (not finished)"}
            </p>
          ))}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Status" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={filter} onChange={(e) => { setFilter(e.target.value as KbFilter); setPage(0); }}>
          {KB_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <Input aria-label="Search condition" placeholder="Condition" className="w-44" value={condition} onChange={(e) => { setCondition(e.target.value); setPage(0); }} />
        <Input aria-label="Search medicine" placeholder="Medicine" className="w-44" value={medicine} onChange={(e) => { setMedicine(e.target.value); setPage(0); }} />
        {isOwner && <Button variant="outline" disabled={!overview} onClick={() => setAdding(true)}>Add a row</Button>}
        {isOwner && <Button variant="outline" onClick={() => setUploading(true)}>Upload review sheet</Button>}
        <span className="text-sm text-muted-foreground">{list ? `${list.count} rows` : "Loading"}</span>
      </div>

      <Card className="hidden md:block">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">Condition</th><th className="p-2">Medicine</th><th className="p-2">Source</th><th className="p-2">Status</th><th className="p-2" /></tr>
          </thead>
          <tbody>
            {list?.rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="p-2">{r.kb_conditions?.label}</td><td className="p-2">{r.medicine}</td><td className="p-2">{r.source}</td><td className="p-2">{status(r)}</td>
                <td className="p-2 text-right"><Button size="sm" variant="outline" aria-label={`Open ${r.medicine} for ${r.kb_conditions?.label}`} onClick={() => setOpen(r.id)}>Open</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="space-y-2 md:hidden">
        {list?.rows.map((r) => (
          <Card key={r.id}>
            <button type="button" className="w-full p-3 text-left text-sm" onClick={() => setOpen(r.id)}>
              <strong>{r.medicine}</strong> for {r.kb_conditions?.label}
              <span className="block text-muted-foreground">{status(r)}</span>
            </button>
          </Card>
        ))}
      </div>
      <div className="flex items-center gap-2 text-sm">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
        <span>Page {page + 1} of {pages}</span>
        <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
      </div>

      {open && <SAKnowledgeRowDialog key={open} id={open} canEdit={isOwner} onClose={() => setOpen(null)} onChanged={changed} onTerms={(id, label) => setTerms({ id, label })} />}
      {terms && <SAKnowledgeTermsDialog conditionId={terms.id} label={terms.label} canEdit={isOwner} onClose={() => setTerms(null)} />}
      {uploading && <SAKnowledgeUploadDialog onClose={() => setUploading(false)} onChanged={changed} />}
      {adding && overview && <SAKnowledgeAddDialog sources={overview.sources} onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); changed(); setOpen(id); }} />}
    </div>
  );
};

export default SAKnowledge;
