import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Stethoscope } from "lucide-react";
import { useErxAccess } from "@/hooks/useErxAccess";
import { logErxEvent } from "@/lib/rx/events";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import type { RxSet } from "@/lib/rx/sets";
import { cleanDiagnosis, useDiagnosisSuggestions, type MedicineSuggestion } from "@/lib/rx/suggestions";
import { fetchUsualDoses, usualKey, type UsualEntry } from "@/lib/rx/usual";
import { toMedicineItems, type MedicineFormItem } from "../rxShared";
import GuidelineSuggestions from "./GuidelineSuggestions";
import SuggestionStrip, { type SuggestionItem } from "./SuggestionStrip";

type Props = {
  diagnosis: string;
  /** The prescribing doctor; null = every doctor of the clinic (the form shows nothing for a team until one is chosen). */
  practitionerId: string | null;
  /** Clinic + login, so a cached answer is never read by another login. */
  scope: string;
  /** The slip as typed so far: a medicine already on it is not offered again. */
  medicines: MedicineFormItem[];
  /** The sets the form already knows (the doctor's own); a suggested set that is not among them is not offered. */
  sets: RxSet[];
  /** Puts one line on the slip. Return false when nothing was added (already there): it is then not logged. */
  onAddLine: (line: MedicineItem) => boolean | void;
  /** Ctrl+Z after an accepted medicine: take that line out again. Absent: no undo is offered. */
  onUndoLine?: () => boolean | void;
  /** Return false when nothing changed (it is then not logged). */
  onApplySet: (set: RxSet) => boolean | void;
  /** For guideline suggestions, which are checked against the patient. */
  patientId?: string;
  consultMode?: string;
};

/** How long the usual doses may take to arrive before the chips are shown without them. */
export const USUAL_WARM_MS = 1500;

const shorten = (s: string) => (s.length > 40 ? `${s.slice(0, 40).trim()}...` : s);
const medLabel = (m: MedicineSuggestion) => `${m.name} ${m.strength}`.trim();

// The medicine name input; when every row is saved (no input on screen) the Add Medicine button instead.
const escapeTarget = () =>
  document.querySelector<HTMLElement>('input[placeholder="e.g. Paracetamol"]') ??
  Array.from(document.querySelectorAll<HTMLElement>("button")).find((b) => b.textContent?.trim().endsWith("Add Medicine")) ??
  null;

const chipClass =
  "flex h-8 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type SetChip = { id: string; label: string; ariaLabel: string; hint?: string };

/**
 * The chips for the doctor's sets. Same keys as SuggestionStrip (one tab stop, Left/Right, Enter/Space accept,
 * Backspace/Delete dismiss, Escape back to the medicine name, Ctrl+Z undo), but each action is logged ONCE by the
 * caller with { set_id, context }, which the strip's own logging (med_key) cannot express.
 */
const SetChips = ({ items, label, onAccept, onDismiss, onUndo, canUndo }: {
  items: SetChip[];
  label: string;
  onAccept: (id: string) => void;
  onDismiss: (id: string) => void;
  onUndo: () => void;
  canUndo: boolean;
}) => {
  const [active, setActive] = useState(0);
  const [announce, setAnnounce] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const undoButton = useRef<HTMLButtonElement>(null);
  const focusUndo = useRef(false);

  // The last chip was dismissed: the Undo button takes focus, so Ctrl+Z still works.
  useEffect(() => {
    if (!focusUndo.current) return;
    focusUndo.current = false;
    undoButton.current?.focus();
  });

  // Escape: a Radix dialog closes on a capture listener of its own, so ours runs in the capture phase first.
  useEffect(() => {
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !box.current?.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      escapeTarget()?.focus();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, []);

  const at = Math.min(active, Math.max(items.length - 1, 0));
  const focusAt = (n: number) => {
    if (items.length === 0) return;
    const it = items[(n + items.length) % items.length];
    setActive(items.indexOf(it));
    refs.current.get(it.id)?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>, it: SetChip, n: number) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (canUndo) { onUndo(); setAnnounce("Restored the dismissed set"); }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case "ArrowRight": e.preventDefault(); focusAt(n + 1); break;
      case "ArrowLeft": e.preventDefault(); focusAt(n - 1); break;
      case "Backspace":
      case "Delete": {
        e.preventDefault();
        const rest = items.filter((v) => v.id !== it.id);
        onDismiss(it.id);
        setAnnounce(`Dismissed ${it.label}. Press Control Z to undo.`);
        const next = rest[Math.min(n, rest.length - 1)];
        if (next) queueMicrotask(() => refs.current.get(next.id)?.focus());
        else focusUndo.current = true;
        break;
      }
      default:
    }
  };

  return (
    <div ref={box}>
      {items.length > 0 && (
        <ul role="toolbar" aria-label={label} aria-orientation="horizontal" className="flex flex-wrap gap-1.5">
          {items.map((it, n) => (
            <li key={it.id}>
              <button
                type="button"
                ref={(el) => { if (el) refs.current.set(it.id, el); else refs.current.delete(it.id); }}
                tabIndex={n === at ? 0 : -1}
                className={chipClass}
                aria-label={it.ariaLabel}
                title={it.hint}
                onFocus={() => setActive(n)}
                onKeyDown={(e) => onKeyDown(e, it, n)}
                onClick={() => { onAccept(it.id); setAnnounce(`Applied ${it.label}.`); }}
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 && canUndo && (
        <button
          type="button"
          ref={undoButton}
          className={chipClass}
          onClick={() => { onUndo(); setAnnounce("Restored the dismissed set"); }}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); onUndo(); setAnnounce("Restored the dismissed set"); } }}
        >
          Undo dismissal
        </button>
      )}
      <p className="sr-only" aria-live="polite" role="status">{announce}</p>
    </div>
  );
};

/**
 * Chips under the diagnosis: medicines the doctor usually prescribes for it, and their sets for it.
 * Smart prescribing only. Nothing is added by itself: accepting a medicine adds ONE line with the
 * doctor's usual dose (when known), accepting a set applies it. Accepts and dismissals are logged.
 *
 * The usual doses are fetched when the suggestions arrive (a medicine chip waits for them, at most
 * USUAL_WARM_MS), so accepting is immediate and never writes from an outdated slip. Dismissals live as long
 * as this component stays mounted for the same clinic login and doctor, through any edit of the diagnosis.
 */
const DiagnosisSuggestionsInner = ({
  diagnosis, practitionerId, scope, medicines, sets, onAddLine, onUndoLine, onApplySet, patientId = "", consultMode = "",
}: Props) => {
  const found = useDiagnosisSuggestions(practitionerId, diagnosis, true, scope);
  const box = useRef<HTMLElement>(null);
  const [warm, setWarm] = useState<{ for: MedicineSuggestion[]; doses: Map<string, UsualEntry> } | null>(null);
  const [ghost, setGhost] = useState<MedicineSuggestion | null>(null);
  const [dismissedSets, setDismissedSets] = useState<ReadonlySet<string>>(new Set());
  const [lastSetDismissed, setLastSetDismissed] = useState<string | null>(null);
  const clean = cleanDiagnosis(diagnosis);

  // The usual doses for the offered medicines, ready before a chip can be tapped.
  useEffect(() => {
    const list = found.medicines;
    if (list.length === 0) return;
    let live = true;
    const done = (doses: Map<string, UsualEntry>) => { if (live) setWarm({ for: list, doses }); };
    const timer = setTimeout(() => done(new Map()), USUAL_WARM_MS);
    fetchUsualDoses(practitionerId, list.map((m) => m.key), scope)
      .then((m) => { clearTimeout(timer); done(m); })
      .catch(() => { clearTimeout(timer); done(new Map()); });
    return () => { live = false; clearTimeout(timer); };
  }, [found.medicines, practitionerId, scope]);

  // An accepted medicine's undo belongs to that diagnosis only.
  useEffect(() => { setGhost(null); }, [clean]);

  const onSlip = new Set(medicines.filter((m) => m.name.trim()).map((m) => usualKey(m)));
  const ready = warm !== null && warm.for === found.medicines;
  const meds = ready ? found.medicines.filter((m) => !onSlip.has(m.key)) : [];
  const setList = found.sets.flatMap((s) => {
    const set = sets.find((x) => x.id === s.setId);
    return set && !dismissedSets.has(s.setId) ? [{ s, set }] : [];
  });
  // A dismissed set can be brought back only while it is still offered for this diagnosis.
  const undoSet = lastSetDismissed !== null && found.sets.some((s) => s.setId === lastSetDismissed) && sets.some((x) => x.id === lastSetDismissed)
    ? lastSetDismissed : null;
  const ghostActive = meds.length === 0 && ghost !== null;
  const what = shorten(clean);

  const medItems: SuggestionItem[] = (ghostActive && ghost ? [ghost] : meds).map((m) => ({
    id: m.key, label: medLabel(m), medKey: m.key,
    hint: `You prescribed this ${m.uses} time${m.uses === 1 ? "" : "s"} for a similar diagnosis`,
  }));

  const acceptMedicine = (key: string): boolean => {
    const m = meds.find((x) => x.key === key);
    if (!m || !warm || warm.for !== found.medicines) return false;
    const usual = warm.doses.get(m.key)?.usual ?? null;
    const line: MedicineItem = {
      name: m.name, strength: m.strength, morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after",
      ...(usual ?? {}),
      ...(m.drugId ? { drug_id: m.drugId } : {}),
    };
    // The neighbour is taken from the chips actually on screen (a dismissed chip is not one of them).
    const shown = Array.from(box.current?.querySelectorAll<HTMLButtonElement>('ul[aria-label^="Often prescribed"] button') ?? []);
    const mine = `Add ${medLabel(m)}`;
    const at = shown.findIndex((b) => b.getAttribute("aria-label") === mine);
    const nextLabel = at >= 0 ? (shown[at + 1] ?? shown[at - 1])?.getAttribute("aria-label") ?? null : null;
    if (onAddLine(line) === false) return false;
    // Keep the keyboard user's place: the accepted chip goes away, so focus moves to its neighbour. When none is
    // left, the strip's own Undo button takes focus (the accepted chip is kept as a suspended ghost for that).
    if (nextLabel) {
      setTimeout(() => {
        Array.from(box.current?.querySelectorAll<HTMLButtonElement>("button") ?? []).find((b) => b.getAttribute("aria-label") === nextLabel)?.focus();
      }, 0);
    } else if (onUndoLine) {
      setGhost(m);
    }
    return true;
  };

  const showBox = meds.length > 0 || setList.length > 0 || ghostActive || undoSet !== null;

  // Always mounted (hidden when empty) so the strips keep what the doctor dismissed while the answer for an
  // edited diagnosis is on its way.
  return (
    <>
    <section
      ref={box}
      aria-label={`Suggestions for ${what}`}
      hidden={!showBox}
      className="space-y-2 rounded-md border border-border/60 bg-secondary/30 p-3"
    >
      <div className="space-y-1" hidden={medItems.length === 0}>
        {meds.length > 0 && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Stethoscope className="h-3 w-3" aria-hidden /> Often prescribed for {what}
          </p>
        )}
        <SuggestionStrip
          label={`Often prescribed for ${what}`}
          context="diagnosis"
          items={medItems}
          suspended={ghostActive}
          onAccept={acceptMedicine}
          onDismiss={() => undefined}
          onUndo={onUndoLine ? () => { const ok = onUndoLine(); if (ok !== false) setGhost(null); return ok; } : undefined}
        />
      </div>
      <div className="space-y-1" hidden={setList.length === 0 && undoSet === null}>
        {setList.length > 0 && <p className="text-xs text-muted-foreground">Your sets for {what}</p>}
        <SetChips
          label={`Your sets for ${what}`}
          items={setList.map(({ s, set }) => ({
            id: s.setId, label: set.name, ariaLabel: `Apply set ${set.name}`,
            hint: s.matchedTag ? `Tagged ${s.matchedTag}` : undefined,
          }))}
          onAccept={(id) => {
            const hit = setList.find((x) => x.s.setId === id);
            if (!hit) return;
            setLastSetDismissed(null);
            if (onApplySet(hit.set) === false) return;
            logErxEvent("suggestion_accepted", { set_id: id, context: "diagnosis" });
          }}
          onDismiss={(id) => {
            logErxEvent("suggestion_rejected", { set_id: id, context: "diagnosis" });
            setDismissedSets((d) => new Set(d).add(id));
            setLastSetDismissed(id);
          }}
          canUndo={undoSet !== null}
          onUndo={() => {
            if (undoSet === null) return;
            const id = undoSet;
            setLastSetDismissed(null);
            setDismissedSets((d) => { const s = new Set(d); s.delete(id); return s; });
          }}
        />
      </div>
    </section>
    <GuidelineSuggestions
      diagnosis={diagnosis} practitionerId={practitionerId} scope={scope} medicines={toMedicineItems(medicines)}
      patientId={patientId} consultMode={consultMode}
      historyNames={found.medicines.map((m) => m.name)} onAddLine={onAddLine}
    />
    </>
  );
};

const DiagnosisSuggestions = (props: Props) => {
  const { enabled } = useErxAccess();
  if (!enabled) return null;
  // A new clinic login or doctor starts with a clean slate of dismissals.
  return <DiagnosisSuggestionsInner key={`${props.scope}|${props.practitionerId ?? ""}`} {...props} />;
};

export default DiagnosisSuggestions;
