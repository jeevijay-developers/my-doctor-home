import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getRecommendationsByIds, kbRpc, listTerms, todayIst } from "@/lib/rx/kbAdmin";
import { applyPlan, parseReviewSheet, planReview, type ApplyResult, type Plan } from "@/lib/rx/kbSheet";

const MAX_BYTES = 2 * 1024 * 1024;

/** Applies a filled guideline review sheet: the owner sees what it asks for before anything is written. */
const SAKnowledgeUploadDialog = ({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) => {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [registration, setRegistration] = useState("");
  const [date, setDate] = useState("");
  const [enable, setEnable] = useState(false);
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [error, setError] = useState("");

  const read = async (file: File | undefined) => {
    setPlan(null);
    setResult(null);
    setError("");
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > MAX_BYTES) throw new Error("The file is larger than 2 MB.");
      const { default: readXlsx } = await import("read-excel-file/browser");
      const sheet = parseReviewSheet(await readXlsx(file));
      const rows = await getRecommendationsByIds(sheet.meds.map((m) => m.id).filter(Boolean));
      setPlan(planReview(sheet, rows));
      setReviewer(sheet.reviewer);
      setRegistration(sheet.registration);
      setDate(sheet.date);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      const done = await applyPlan(plan, { reviewer: reviewer.trim(), registration: registration.trim(), date, enable },
        { rpc: kbRpc, listTerms }, (n, total) => setProgress(`${n} of ${total}`));
      setResult(done);
      setPlan(null);
    } finally {
      setBusy(false);
      setProgress("");
      onChanged();
    }
  };

  const ready = !!plan && plan.approve.length + plan.reject.length > 0 && !!reviewer.trim() && !!date && date <= todayIst();

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Upload a filled review sheet</DialogTitle>
          <DialogDescription>Nothing is written until you press Apply.</DialogDescription>
        </DialogHeader>
        <Input type="file" accept=".xlsx" aria-label="Review sheet" disabled={busy} onChange={(e) => read(e.target.files?.[0])} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        {plan && (
          <div className="space-y-3 text-sm">
            <p>
              {plan.approve.length} to approve, {plan.reject.length} rejected, {plan.undecided} left blank, {plan.skipped.length} cannot be applied.
              Names for {plan.terms.length} conditions.
            </p>
            {plan.skipped.length > 0 && (
              <ul className="max-h-32 list-disc overflow-y-auto pl-5 text-muted-foreground">
                {plan.skipped.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            )}
            <div>
              <Label htmlFor="kb-sheet-reviewer">Reviewer name</Label>
              <Input id="kb-sheet-reviewer" value={reviewer} maxLength={120} onChange={(e) => setReviewer(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="kb-sheet-registration">Registration number</Label>
              <Input id="kb-sheet-registration" value={registration} maxLength={60} onChange={(e) => setRegistration(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="kb-sheet-date">Date of review</Label>
              <Input id="kb-sheet-date" type="date" max={todayIst()} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox id="kb-sheet-enable" checked={enable} onCheckedChange={(v) => setEnable(v === true)} />
              <Label htmlFor="kb-sheet-enable" className="font-normal">
                Also switch them on. Every clinic with smart prescribing and guideline suggestions will see them.
              </Label>
            </div>
            <Button disabled={!ready || busy} onClick={apply}>{busy ? `Applying ${progress}` : "Apply"}</Button>
          </div>
        )}

        {result && (
          <div role="status" className="space-y-2 text-sm">
            <p>{result.approved} approved, {result.rejected} rejected, {result.names} names approved, {result.failures.length} failed.</p>
            {result.failures.length > 0 && (
              <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-destructive">
                {result.failures.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default SAKnowledgeUploadDialog;
