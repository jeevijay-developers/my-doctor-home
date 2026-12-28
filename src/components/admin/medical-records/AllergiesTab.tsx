import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { useErxAccess } from "@/hooks/useErxAccess";
import { useProfile } from "@/hooks/useProfile";
import { getDrugMasterByIds, searchDrugMaster, type DrugRow } from "@/lib/rx/drugMaster";
import RecordManager, { RecordItem } from "./RecordManager";

const TYPE_LABEL: Record<string, string> = { drug: "Drug Allergy", food: "Food Allergy", other: "Other Allergy" };
const SEVERITY_CLASS: Record<string, string> = {
  mild: "bg-warning/10 text-warning",
  moderate: "bg-orange-500/10 text-orange-600",
  severe: "bg-destructive/10 text-destructive",
};

type DrugAllergy = { id: string; allergy_name: string; allergy_type: string; drug_id: string | null };
type UntypedTable = {
  select: (c: string) => { eq: (k: string, v: string) => { is: (k: string, v: null) => PromiseLike<{ data: unknown; error?: { message: string } | null }> } };
  update: (v: Record<string, unknown>) => { eq: (k: string, v: string) => PromiseLike<{ error: { message: string } | null }> };
};
const allergyTable = () => supabase.from("patient_allergies") as unknown as UntypedTable;

const drugLabel = (d: DrugRow) => [d.genericName, d.strength, d.form].filter(Boolean).join(" ");

/** True when the allergy name still plausibly names the linked drug: generic, brand or composition (an edit may have changed it). */
const nameMatchesDrug = (allergy: string, drug: DrugRow) => {
  const a = allergy.trim().toLowerCase();
  // Generic, brand and composition only: strength and form words ("tablet") must not make a wrong link look right.
  const d = [drug.genericName, drug.brandName, drug.composition].filter(Boolean).join(" ").toLowerCase();
  return !a || !d || d.includes(a) || a.split(/\s+/).some((w) => w.length > 2 && d.includes(w));
};

const SEARCH_DEBOUNCE_MS = 250;

/** Smart prescribing only: ties a drug allergy to a drug master entry so prescribing can warn about it. */
const DrugLinks = ({ patientId, clinicId, refreshKey, onChange }: {
  patientId: string; clinicId: string; refreshKey: number; onChange: () => void;
}) => {
  const [rows, setRows] = useState<DrugAllergy[]>([]);
  const [drugs, setDrugs] = useState<Record<string, DrugRow>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DrugRow[]>([]);
  const [search, setSearch] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await allergyTable().select("id, allergy_name, allergy_type, drug_id").eq("patient_id", patientId).is("deleted_at", null);
    if (error) { setLoadError(true); return; } // keep what is on screen
    setLoadError(false);
    // Drug allergies, plus any other row that still carries a link (its type was edited), so that link can be cleared.
    const list = ((Array.isArray(data) ? data : []) as DrugAllergy[]).filter((r) => r.allergy_type === "drug" || !!r.drug_id);
    setRows(list);
    const ids = [...new Set(list.map((r) => r.drug_id).filter((x): x is string => !!x))];
    try {
      const found = await getDrugMasterByIds(clinicId, ids);
      setDrugs(Object.fromEntries(found.map((d) => [d.id, d])));
    } catch { setDrugs({}); }
  }, [patientId, clinicId]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) { setResults([]); setSearch("idle"); return; }
    let live = true;
    setResults([]);
    setSearch("loading");
    const timer = setTimeout(() => {
      searchDrugMaster(clinicId, q)
        .then((r) => { if (live) { setResults(r); setSearch("done"); } })
        .catch(() => { if (live) { setResults([]); setSearch("error"); } });
    }, SEARCH_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [open, query, clinicId]);

  const setLink = async (id: string, drugId: string | null) => {
    const { error } = await allergyTable().update({ drug_id: drugId, updated_by: clinicId }).eq("id", id);
    if (error) { toast.error("Could not update the drug link"); return; }
    toast.success(drugId ? "Allergy linked to drug" : "Drug link removed");
    setOpen(null); setQuery(""); setResults([]);
    await load();
    onChange();
  };

  if (rows.length === 0 && !loadError) return null;
  return (
    <Card className="border-border/60 shadow-none">
      <CardContent className="p-4 space-y-3">
        <h4 className="font-heading font-semibold text-sm text-foreground">Link drug allergies to the drug master</h4>
        {loadError && <p role="alert" className="text-xs text-destructive">Could not load the drug allergies. Showing the last list.</p>}
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="text-sm space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-medium">{r.allergy_name}</span>
                {r.drug_id ? (
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Linked: {drugs[r.drug_id] ? drugLabel(drugs[r.drug_id]) : "drug"}</span>
                    {drugs[r.drug_id] && !nameMatchesDrug(r.allergy_name, drugs[r.drug_id]) && (
                      <span role="alert" className="text-xs text-warning">Check this link: the allergy name no longer matches the drug.</span>
                    )}
                    <Button size="sm" variant="outline" className="h-7 text-xs" aria-label={`Clear drug link for ${r.allergy_name}`}
                      onClick={() => setLink(r.id, null)}>Clear</Button>
                  </span>
                ) : (
                  <Button size="sm" variant="outline" className="h-7 text-xs" aria-label={`Link ${r.allergy_name} to drug master`}
                    onClick={() => { setOpen(open === r.id ? null : r.id); setQuery(""); setResults([]); }}>
                    Link to drug master
                  </Button>
                )}
              </div>
              {open === r.id && !r.drug_id && (
                <div className="space-y-1.5">
                  <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a drug" aria-label="Search drug master" className="h-9" />
                  <p aria-live="polite" className="text-xs text-muted-foreground">
                    {search === "loading" ? "Searching…" : search === "error" ? "Search failed, try again." : search === "done" && results.length === 0 ? "No matching drug." : ""}
                  </p>
                  {results.length > 0 && (
                    <ul className="border rounded-md divide-y">
                      {results.map((d) => (
                        <li key={d.id}>
                          <button type="button" className="w-full text-left px-3 py-1.5 text-xs hover:bg-secondary" onClick={() => setLink(r.id, d.id)}>
                            {drugLabel(d)}{d.brandName ? ` (${d.brandName})` : ""}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};

const AllergiesTab = ({ patientId, doctorId, onChange }: { patientId: string; doctorId: string; onChange?: () => void }) => {
  const { enabled } = useErxAccess();
  const { can } = useProfile();
  // The drug master answers only to prescribers; without that it would read "No matching drug".
  const canLink = can("prescriptions.view") || can("prescriptions.create");
  const [refreshKey, setRefreshKey] = useState(0);
  const changed = () => { setRefreshKey((k) => k + 1); onChange?.(); };
  return (
    <div className="space-y-4">
      <RecordManager
        table="patient_allergies"
        patientId={patientId}
        doctorId={doctorId}
        icon={AlertTriangle}
        iconColorClass="text-destructive"
        title="Allergies"
        addLabel="Add Allergy"
        successLabel="Allergy"
        orderBy="created_at"
        emptyTitle="No allergies recorded"
        emptyHint="Add known drug, food or other allergies"
        defaultValues={{ allergy_type: "drug", allergy_name: "", reaction: "", severity: "mild", notes: "", is_active: true }}
        fields={[
          { key: "allergy_name", label: "Allergy Name", type: "text", required: true, placeholder: "e.g. Penicillin", colSpan: 2 },
          { key: "allergy_type", label: "Allergy Type", type: "select", options: [
            { value: "drug", label: "Drug Allergy" },
            { value: "food", label: "Food Allergy" },
            { value: "other", label: "Other Allergy" },
          ] },
          { key: "severity", label: "Severity", type: "select", options: [
            { value: "mild", label: "Mild" },
            { value: "moderate", label: "Moderate" },
            { value: "severe", label: "Severe" },
          ] },
          { key: "reaction", label: "Reaction", type: "text", placeholder: "e.g. Rash, swelling", colSpan: 2 },
          { key: "is_active", label: "Status", type: "boolean", trueLabel: "Active", falseLabel: "Inactive" },
          { key: "notes", label: "Notes", type: "textarea", colSpan: 2 },
        ]}
        renderItem={(row: RecordItem) => ({
          heading: String(row.allergy_name),
          badges: [
            { label: TYPE_LABEL[String(row.allergy_type)] || "Other Allergy", className: "bg-secondary text-muted-foreground" },
            { label: String(row.severity).charAt(0).toUpperCase() + String(row.severity).slice(1), className: SEVERITY_CLASS[String(row.severity)] },
            ...(row.is_active === false ? [{ label: "Inactive", className: "bg-secondary text-muted-foreground" }] : []),
          ],
          lines: [
            ...(row.reaction ? [{ label: "Reaction", value: String(row.reaction) }] : []),
            ...(row.notes ? [{ label: "Notes", value: String(row.notes) }] : []),
          ],
        })}
        onChange={changed}
      />
      {enabled && canLink && <DrugLinks patientId={patientId} clinicId={doctorId} refreshKey={refreshKey} onChange={() => onChange?.()} />}
    </div>
  );
};

export default AllergiesTab;
