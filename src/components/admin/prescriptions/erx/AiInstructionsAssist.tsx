import { useEffect, useRef, useState } from "react";
import { Copy, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { draftInstructions, fetchAiAccess, linesForAssist, type AssistLanguage } from "@/lib/rx/aiAssist";
import { toMedicineItems, validateMedicines, type MedicineFormItem } from "../rxShared";

type Props = {
  medicines: MedicineFormItem[];
  /** Only used to drop the draft when the patient changes; it is never sent. */
  patientId: string;
  className?: string;
};

/**
 * Asks for a plain-language draft of the medicine lines. It has no way to write into the prescription: the doctor
 * reads it, edits it and copies it. The draft lives only here and goes when the lines, patient or language change.
 */
const AiInstructionsAssist = ({ medicines, patientId, className }: Props) => {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [language, setLanguage] = useState<AssistLanguage>("en");
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const run = useRef(0);
  const hasMedicine = medicines.some((m) => m.name.trim());
  // `saved` only says whether a row is collapsed on screen.
  const key = JSON.stringify([patientId, language, medicines.map((m) => ({ ...m, saved: false }))]);
  const [shownKey, setShownKey] = useState(key);

  // Cleared during render, so an out-of-date draft is never painted and never comes back.
  if (key !== shownKey) {
    setShownKey(key);
    setDraft(null);
    setBusy(false);
    setError("");
    setStatus("");
  }
  // An answer still on its way belongs to the old lines.
  useEffect(() => () => { run.current++; }, [key]);

  // Nothing is asked until there is a medicine to describe.
  useEffect(() => {
    if (!hasMedicine || allowed !== null) return;
    let live = true;
    void fetchAiAccess().then((ok) => { if (live) setAllowed(ok); });
    return () => { live = false; };
  }, [hasMedicine, allowed]);

  if (!allowed || !hasMedicine) return null;

  const ask = async () => {
    setError("");
    setStatus("");
    setDraft(null);
    const unfinished = validateMedicines(medicines);
    if (unfinished) { setError(unfinished); return; }
    const mine = ++run.current;
    setBusy(true);
    const result = await draftInstructions(linesForAssist(toMedicineItems(medicines)), language);
    if (mine !== run.current) return;
    setBusy(false);
    if (result.ok === false) { setError(result.message); return; }
    setDraft(result.text);
    setStatus("A draft is ready below.");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft ?? "");
      setStatus("Copied. Paste it where you want it.");
    } catch {
      setStatus("Could not copy. Select the text and copy it yourself.");
    }
  };

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={ask} disabled={busy}>
          <Sparkles className="h-4 w-4 mr-1" aria-hidden /> {busy ? "Drafting…" : "Draft patient instructions"}
        </Button>
        <Label htmlFor="rx-ai-language" className="sr-only">Language</Label>
        <select
          id="rx-ai-language"
          value={language}
          onChange={(e) => setLanguage(e.target.value as AssistLanguage)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="en">English</option>
          <option value="hi">Hindi</option>
        </select>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {draft !== null && (
        <div className="space-y-2 rounded-md border border-dashed border-ai-purple/50 p-3">
          <Label htmlFor="rx-ai-draft" className="text-xs">Suggestion from an AI helper. Read and edit it. You decide.</Label>
          <Textarea id="rx-ai-draft" rows={6} value={draft} onChange={(e) => { setDraft(e.target.value); setStatus(""); }} />
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={copy}>
              <Copy className="h-4 w-4 mr-1" aria-hidden /> Copy text
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setDraft(null); setStatus(""); }}>
              <X className="h-4 w-4 mr-1" aria-hidden /> Dismiss
            </Button>
          </div>
        </div>
      )}
      <p role="status" aria-live="polite" className="text-xs text-muted-foreground">{status}</p>
    </div>
  );
};

export default AiInstructionsAssist;
