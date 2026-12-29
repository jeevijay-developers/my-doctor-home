import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getRecommendation, kbRpc, searchGenericDrugs, todayIst, type KbDrug, type KbRecommendation } from "@/lib/rx/kbAdmin";

const SCHEDULES = [
  ["none", "No schedule"], ["h", "H"], ["h1", "H1"], ["x", "X (never suggested)"], ["ndps", "NDPS (never suggested)"], ["unknown", "Not known"],
] as const;

type Props = { id: string; canEdit: boolean; onClose: () => void; onChanged: () => void; onTerms: (conditionId: string, label: string) => void };

const Field = ({ label, value }: { label: string; value: string | null | undefined }) =>
  value ? <div className="grid grid-cols-[8rem_1fr] gap-2 text-sm"><dt className="text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div> : null;

const drugLabel = (d: KbDrug) =>
  `${d.generic_name} ${d.strength ?? ""} (${d.form})${d.schedule_known ? `, schedule ${d.schedule_class}` : ""}`;

/** One row: what the source says (read-only), what the reviewer records, approval and the separate on switch. */
const SAKnowledgeRowDialog = ({ id, canEdit, onClose, onChanged, onTerms }: Props) => {
  const [row, setRow] = useState<KbRecommendation | null>(null);
  const [schedule, setSchedule] = useState("unchecked");
  const [drugId, setDrugId] = useState<string | null>(null);
  const [drugName, setDrugName] = useState(""); // the search box
  const [linked, setLinked] = useState<{ id: string; name: string } | null>(null);
  const [drugs, setDrugs] = useState<KbDrug[]>([]);
  const [note, setNote] = useState("");
  const [citation, setCitation] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [registration, setRegistration] = useState("");
  const [on, setOn] = useState(todayIst);
  const [attest, setAttest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const show = (r: KbRecommendation | null) => {
    setRow(r);
    if (!r) return;
    setSchedule(r.reviewer_schedule);
    setDrugId(r.drug_id);
    setNote(r.india_note ?? "");
    setCitation(r.citation ?? "");
    setAttest(false);
  };

  useEffect(() => {
    let live = true;
    getRecommendation(id).then((r) => { if (live) show(r); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [id]);

  // What is linked is read from the database, never from what was typed in the search box.
  useEffect(() => {
    if (!drugId || linked?.id === drugId) return;
    let live = true;
    kbRpc<KbDrug[]>("kb_get_drug", { _id: drugId })
      .then((d) => { if (live && d?.[0]) setLinked({ id: drugId, name: drugLabel(d[0]) }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [drugId, linked?.id]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      show(await getRecommendation(id));
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const dirty = !!row && (schedule !== row.reviewer_schedule || drugId !== row.drug_id || note !== (row.india_note ?? "") || citation !== (row.citation ?? ""));
  const patch = { reviewer_schedule: schedule, drug_id: drugId, india_note: note, citation };
  const canApprove = !!row && canEdit && row.is_active && !dirty && (!drugId || linked?.id === drugId) && schedule !== "unchecked" && attest && reviewer.trim() !== "" && on !== "";

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{row ? `${row.medicine} for ${row.kb_conditions?.label}` : "Loading"}</DialogTitle>
          <DialogDescription>
            {row ? (row.enabled ? "Live" : row.reviewed_on ? "Approved, switched off" : "Not approved") + (row.is_active ? "" : " (retired)") : ""}
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {row && (
          <div className="space-y-4">
            <dl className="space-y-1 rounded-md bg-secondary/40 p-3">
              <Field label="Source" value={`${row.source}${row.release === "reviewer" ? "" : `, release ${row.release}`}`} />
              <Field label="ICD-11" value={row.kb_conditions?.icd11_code} />
              <Field label="List" value={[row.list_type, row.children_list ? "children's list" : ""].filter(Boolean).join(", ")} />
              <Field label="Antibiotic group" value={row.aware_group} />
              <Field label="Formulations" value={row.formulations} />
              <Field label="Restrictions" value={row.restrictions} />
              <Field label="Approved by" value={row.reviewed_on ? `${row.reviewed_by} on ${row.reviewed_on}` : null} />
            </dl>
            <button type="button" className="text-sm underline" onClick={() => onTerms(row.condition_id, row.kb_conditions?.label ?? "")}>
              Wording for this condition
            </button>

            <fieldset disabled={!canEdit || busy} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="kb-schedule">Schedule, as you checked it</Label>
                <select id="kb-schedule" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={schedule} onChange={(e) => setSchedule(e.target.value)}>
                  <option value="unchecked" disabled>Choose</option>
                  {SCHEDULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="kb-drug">Drug list entry (generic only, optional)</Label>
                <p className="text-xs text-muted-foreground">
                  {drugId ? (linked?.id === drugId ? linked.name : "Linked, loading the entry") : "Not linked"}
                  {drugId && <button type="button" className="ml-2 underline" onClick={() => setDrugId(null)}>Remove</button>}
                </p>
                <div className="flex gap-2">
                  <Input id="kb-drug" placeholder="Search the drug list" value={drugName} onChange={(e) => setDrugName(e.target.value)} />
                  <Button type="button" variant="outline" onClick={() => void searchGenericDrugs(drugName || row.medicine).then(setDrugs).catch((e: Error) => setError(e.message))}>Search</Button>
                </div>
                <ul>
                  {drugs.map((d) => (
                    <li key={d.id}>
                      <button type="button" className="text-left text-xs underline" onClick={() => { setDrugId(d.id); setLinked({ id: d.id, name: drugLabel(d) }); setDrugs([]); }}>
                        {d.generic_name} {d.strength} ({d.form}){d.schedule_known ? `, schedule ${d.schedule_class}` : ""}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="space-y-1"><Label htmlFor="kb-note">India note (optional)</Label><Input id="kb-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="kb-cite">Citation</Label><Input id="kb-cite" maxLength={300} value={citation} onChange={(e) => setCitation(e.target.value)} /></div>
              <Button type="button" disabled={!dirty} onClick={() => void run(() => kbRpc("kb_save_recommendation", { _id: id, _patch: patch }))}>Save changes</Button>
              <p className="text-xs text-muted-foreground">Saving a change removes the approval and switches the row off.</p>
            </fieldset>

            <fieldset disabled={!canEdit || busy} className="space-y-3 border-t pt-3">
              <legend className="text-sm font-medium">Approve</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input aria-label="Reviewer name" placeholder="Reviewer name" maxLength={120} value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
                <Input aria-label="Registration number" placeholder="Registration no. (optional)" maxLength={60} value={registration} onChange={(e) => setRegistration(e.target.value)} />
                <Input aria-label="Review date" type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox aria-label="I checked this row against the source" checked={attest} onCheckedChange={(v) => setAttest(v === true)} />
                I checked this row against the source and it is fit to show as a suggestion
              </label>
              <Button type="button" disabled={!canApprove} onClick={() => void run(() => kbRpc("kb_approve_recommendation", {
                _id: id, _reviewer: reviewer.trim(), _registration: registration.trim() || null, _on: on, _version: row.version,
              }))}>Approve this row</Button>
              <div className="flex items-center justify-between">
                <Label htmlFor="kb-on">Shown to clinics</Label>
                <Switch id="kb-on" checked={row.enabled} disabled={!canEdit || busy || (!row.enabled && (!row.reviewed_on || !row.is_active || dirty))}
                  onCheckedChange={(v) => void run(() => kbRpc("kb_set_recommendation_enabled", { _id: id, _enabled: v }))} />
              </div>
            </fieldset>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default SAKnowledgeRowDialog;
