import { useEffect, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { formatIstDate } from "@/lib/istDate";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { logErxEvent } from "@/lib/rx/events";
import { ingredientKey } from "@/lib/rx/safety";
import { cleanDiagnosis } from "@/lib/rx/suggestions";
import {
  linkClinicTerm, listConditions, useGuidelineSuggestions, type GuidelineInput, type GuidelineItem,
} from "@/lib/rx/kbSuggestions";

type Props = GuidelineInput & {
  /** Medicines the clinic's own history already offers above: not repeated here. */
  historyNames: string[];
  onAddLine: (line: MedicineItem) => boolean | void;
};

const chip =
  "flex h-8 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const link = "text-xs underline underline-offset-2 text-muted-foreground hover:text-foreground";
const FACTS: Record<string, string> = { age: "Age", pregnancy: "Pregnancy", kidney: "Kidney function", allergies: "Allergies" };

const badge = (i: GuidelineItem) =>
  i.schedule === "h" || i.schedule === "h1" ? i.schedule.toUpperCase() : i.schedule === "unknown" ? "Schedule not known" : "";

const hint = (i: GuidelineItem) =>
  [
    `Listed in ${i.sourceTitle} for ${i.condition}${i.listType ? ` (${i.listType})` : ""}${i.childrenList ? ", children's list" : ""}.`,
    i.reviewedOn ? `Reviewed on ${formatIstDate(i.reviewedOn)}.` : "",
    i.restrictions ?? "",
    i.indiaNote ?? "",
    i.citation ?? "",
    "Not a recommendation for this patient: you choose the medicine, product and dose.",
  ].filter(Boolean).join(" ");

const storageKey = (scope: string) => `erx.kb.hidden:${scope}`;
const readHidden = (scope: string) => { try { return localStorage.getItem(storageKey(scope)) === "1"; } catch { return false; } };

/** A second, separately labelled row under the clinic's own suggestions. A tap adds the generic name only. */
const GuidelineSuggestions = ({ historyNames, onAddLine, ...input }: Props) => {
  const [hidden, setHidden] = useState(() => readHidden(input.scope));
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [picker, setPicker] = useState<{ query: string; list: { id: string; label: string }[] } | null>(null);
  const { answer, refresh } = useGuidelineSuggestions(input, !hidden);
  const clinicId = input.scope.split("|")[0];
  // With no live condition at all (nothing approved yet) the row stays out of the way entirely.
  const [hasContent, setHasContent] = useState(false);
  const on = answer.state !== "none";
  useEffect(() => {
    if (!on) return;
    let live = true;
    listConditions(clinicId, "").then((l) => { if (live) setHasContent(l.length > 0); }).catch(() => undefined);
    return () => { live = false; };
  }, [on, clinicId]);

  const toggle = (next: boolean) => {
    setHidden(next);
    try { localStorage.setItem(storageKey(input.scope), next ? "1" : "0"); } catch { /* not remembered */ }
  };

  if (hidden) {
    return <button type="button" className={link} onClick={() => toggle(false)}>Show guideline suggestions</button>;
  }
  if (answer.state === "none" || !hasContent) return null;
  if (answer.state === "needs_patient") {
    return <p className="text-xs text-muted-foreground">Choose the patient to see guideline suggestions.</p>;
  }

  const inHistory = new Set(historyNames.map((n) => ingredientKey({ name: n } as MedicineItem)));
  const items = answer.items.filter((i) => !dismissed.has(i.recId) && !inHistory.has(ingredientKey({ name: i.medicine } as MedicineItem)));
  const alsoHistory = answer.items.filter((i) => inHistory.has(ingredientKey({ name: i.medicine } as MedicineItem))).map((i) => i.medicine);
  const fuzzy = answer.matched.find((m) => m.how === "fuzzy");
  const unmatched = answer.matched.length === 0;
  if (!unmatched && items.length === 0 && answer.hidden === 0 && alsoHistory.length === 0) return null;

  const search = async (query: string) => {
    setPicker({ query, list: [] });
    const list = await listConditions(clinicId, query);
    setPicker((p) => (p && p.query === query ? { query, list } : p));
  };

  if (unmatched) {
    return (
      <div className="space-y-1.5">
        {!picker ? (
          <button type="button" className={link} onClick={() => void search("")}>
            No guideline match. Link this wording to a condition
          </button>
        ) : (
          <div className="space-y-1.5 rounded-md border border-border/60 p-3">
            <input
              aria-label="Search conditions"
              placeholder="Search conditions"
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              value={picker.query}
              onChange={(e) => void search(e.target.value)}
            />
            {picker.list.length === 0 && <p className="text-xs text-muted-foreground">No condition found.</p>}
            <div className="flex flex-wrap gap-1.5">
              {picker.list.map((c) => (
                <button
                  key={c.id} type="button" className={chip}
                  onClick={async () => { if (await linkClinicTerm(cleanDiagnosis(input.diagnosis), c.id)) { setPicker(null); refresh(); } }}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <button type="button" className={link} onClick={() => setPicker(null)}>Cancel</button>
          </div>
        )}
      </div>
    );
  }

  const add = (i: GuidelineItem) => {
    const line: MedicineItem = {
      name: i.medicine, strength: "", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after",
      generic: i.medicine, ...(i.drugId ? { drug_id: i.drugId } : {}),
    };
    if (onAddLine(line) === false) return;
    logErxEvent("suggestion_accepted", { rec_id: i.recId, med_key: i.medicine.toLowerCase(), context: "guideline" });
  };
  const dismiss = (i: GuidelineItem) => {
    logErxEvent("suggestion_rejected", { rec_id: i.recId, med_key: i.medicine.toLowerCase(), context: "guideline" });
    setDismissed((d) => new Set(d).add(i.recId));
  };

  const missing = answer.notChecked.map((f) => FACTS[f] ?? f);
  const credit = [...new Set(items.map((i) => i.attribution).filter(Boolean))];

  return (
    <section aria-label="Guideline suggestions" className="space-y-2 rounded-md border border-dashed border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <BookOpen className="h-3 w-3" aria-hidden /> Guideline suggestions (aid only)
          {fuzzy && <span>&middot; closest match: {fuzzy.condition}</span>}
        </p>
        <button type="button" className={link} onClick={() => toggle(true)}>Hide</button>
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((i) => (
          <li key={i.recId} className="flex items-center gap-0.5">
            <button type="button" className={chip} title={hint(i)} aria-label={`Add ${i.medicine} from guideline`} onClick={() => add(i)}>
              {i.medicine}
              {i.condition && <span className="text-muted-foreground">for {i.condition}</span>}
              {badge(i) && <span className="rounded bg-muted px-1 text-[10px]">{badge(i)}</span>}
            </button>
            <button type="button" className="rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label={`Dismiss ${i.medicine}`} onClick={() => dismiss(i)}>
              <X className="h-3 w-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {items.flatMap((i) => i.warnings.map((w) => (
        <p key={`${i.recId}-${w.code}-${w.message}`} className="text-xs text-warning">{i.medicine}: {w.message}</p>
      )))}
      {items.filter((i) => i.restrictions || i.indiaNote).map((i) => (
        <p key={`limit-${i.recId}`} className="text-xs">{i.medicine}: {[i.restrictions, i.indiaNote].filter(Boolean).join(". ")}</p>
      ))}
      {alsoHistory.length > 0 && (
        <p className="text-xs text-muted-foreground">Also in the guideline, offered above: {alsoHistory.join(", ")}.</p>
      )}
      {answer.hidden > 0 && (
        <p className="text-xs text-muted-foreground">
          {answer.hidden} suggestion{answer.hidden === 1 ? "" : "s"} hidden because of this patient's record.
        </p>
      )}
      {missing.length > 0 && <p className="text-xs text-muted-foreground">{missing.join(", ")} not recorded: those checks were not run.</p>}
      {credit.map((c) => <p key={c} className="text-[11px] text-muted-foreground">Source: {c} Reviewed for Doctylia.</p>)}
    </section>
  );
};

export default GuidelineSuggestions;
