import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { logErxEvent } from "@/lib/rx/events";

export type SuggestionItem = {
  id: string;
  label: string;
  hint?: string;
  /** Accessible name; default "Add <label>". */
  ariaLabel?: string;
  /** Logged as ref.med_key; default the id. */
  medKey?: string;
  icon?: ReactNode;
};

type Props = {
  items: SuggestionItem[];
  /** Return false when nothing was added (it is then not logged, announced or undoable). May answer later. */
  onAccept: (id: string) => boolean | void | Promise<boolean | void>;
  onDismiss: (id: string) => void;
  /**
   * Called when Ctrl+Z undoes an accept; return false when it could not. Without it an accept cannot be
   * undone, so the strip neither offers nor announces undo for it. A dismissal is restored by the strip itself.
   */
  onUndo?: () => boolean | void;
  /** True while the chips must not show (e.g. the medicine is already on the slip) but an undo may still be due. */
  suspended?: boolean;
  /** Logged with every accept and dismissal, e.g. "favourite". */
  context: string;
  label: string;
  /** Escape: where focus goes (default: the medicine name input). */
  escapeTarget?: () => HTMLElement | null;
  /** Extra controls after a chip (e.g. delete). */
  renderExtra?: (item: SuggestionItem) => ReactNode;
};

const chipClass =
  "flex h-8 items-center gap-1 rounded-full px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// The medicine name input; when every row is saved (no input on screen) the Add Medicine button instead.
const defaultEscapeTarget = () =>
  document.querySelector<HTMLElement>('input[placeholder="e.g. Paracetamol"]') ??
  Array.from(document.querySelectorAll<HTMLElement>("button")).find((b) => b.textContent?.trim().endsWith("Add Medicine")) ??
  null;

/**
 * A row of suggestion chips for the keyboard: one tab stop, Left/Right move, Enter/Space accept,
 * Backspace/Delete dismiss, Escape back to the medicine name, Ctrl+Z undo once.
 * Nothing is pre-selected and there is no accept-all.
 */
const SuggestionStrip = ({ items, onAccept, onDismiss, onUndo, suspended = false, context, label, escapeTarget = defaultEscapeTarget, renderExtra }: Props) => {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [last, setLast] = useState<{ kind: "accept" | "dismiss"; item: SuggestionItem } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [active, setActive] = useState(0); // tab stop only: focusing happens on a key press
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const box = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"undo" | string | null>(null);

  // Escape runs in the capture phase on the window: a Radix dialog closes on a capture listener of its
  // own on the document, which a React onKeyDown would reach too late.
  useEffect(() => {
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !box.current?.contains(e.target as Node)) return;
      // Always swallow it: a chip is not where a dialog should close from.
      e.preventDefault();
      e.stopPropagation();
      escapeTarget()?.focus();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [escapeTarget]);

  const visible = suspended ? [] : items.filter((i) => !dismissed.has(i.id));
  // While suspended only an accept can still be undone (a dismissed chip would not come back into view).
  const showUndo = !!last && visible.length === 0 && (!suspended || last.kind === "accept");

  useEffect(() => {
    const want = pendingFocus.current;
    if (!want) return;
    const el = want === "undo" ? undoButton.current : refs.current.get(want);
    pendingFocus.current = null; // one try: a stale request must never steal focus later
    el?.focus();
  });

  if (items.length === 0) return null;
  const at = Math.min(active, Math.max(visible.length - 1, 0));

  const focusAt = (n: number) => {
    const it = visible[(n + visible.length) % visible.length];
    setActive(visible.indexOf(it));
    refs.current.get(it.id)?.focus();
  };

  const accept = (it: SuggestionItem) => {
    const done = (added: boolean | void) => {
      if (added === false) return; // nothing went in: nothing to log, announce or undo
      logErxEvent("suggestion_accepted", { med_key: it.medKey ?? it.id, context });
      if (onUndo) {
        setLast({ kind: "accept", item: it });
        setAnnounce(`Added ${it.label}. Press Control Z to undo.`);
        pendingFocus.current = "undo"; // the chip may go away with the add; the undo button takes focus then
      } else {
        setLast(null);
        setAnnounce(`Added ${it.label}.`);
      }
    };
    const r = onAccept(it.id);
    if (r instanceof Promise) void r.then(done, () => undefined);
    else done(r);
  };
  const dismiss = (it: SuggestionItem, n: number) => {
    onDismiss(it.id);
    logErxEvent("suggestion_rejected", { med_key: it.medKey ?? it.id, context });
    setDismissed((d) => new Set(d).add(it.id));
    setLast({ kind: "dismiss", item: it });
    setAnnounce(`Dismissed ${it.label}. Press Control Z to undo.`);
    const rest = visible.filter((v) => v.id !== it.id);
    if (rest.length > 0) {
      const next = rest[Math.min(n, rest.length - 1)];
      setActive(rest.indexOf(next));
      // After the chip is gone from the DOM.
      queueMicrotask(() => refs.current.get(next.id)?.focus());
    } else {
      pendingFocus.current = "undo"; // the last chip is gone: Undo takes focus so Ctrl+Z still works
    }
  };
  const undo = () => {
    if (!last) return;
    const { kind, item } = last;
    setLast(null); // once
    pendingFocus.current = item.id;
    if (kind === "dismiss") {
      setDismissed((d) => { const s = new Set(d); s.delete(item.id); return s; });
      setAnnounce(`Restored ${item.label}`);
    } else if (onUndo?.() === false) {
      pendingFocus.current = null;
      setAnnounce(`Could not undo adding ${item.label}`);
    } else {
      setAnnounce(`Undid adding ${item.label}`);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>, it: SuggestionItem, n: number) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case "ArrowRight": e.preventDefault(); focusAt(n + 1); break;
      case "ArrowLeft": e.preventDefault(); focusAt(n - 1); break;
      case "Enter":
      case " ": e.preventDefault(); accept(it); break;
      case "Backspace":
      case "Delete": e.preventDefault(); dismiss(it, n); break;
      default:
    }
  };

  return (
    <div ref={box}>
      {visible.length > 0 && (
      <ul role="toolbar" aria-label={label} aria-orientation="horizontal" className="flex flex-wrap gap-1.5">
        {visible.map((it, n) => (
          <li key={it.id} className="flex items-center rounded-full border border-border bg-background">
            <button
              type="button"
              ref={(el) => { if (el) refs.current.set(it.id, el); else refs.current.delete(it.id); }}
              tabIndex={n === at ? 0 : -1}
              className={chipClass}
              aria-label={it.ariaLabel ?? `Add ${it.label}`}
              title={it.hint}
              onFocus={() => setActive(n)}
              onKeyDown={(e) => onKeyDown(e, it, n)}
              onKeyUp={(e) => { if (e.key === " ") e.preventDefault(); }}
              onClick={() => accept(it)}
            >
              {it.icon} {it.label}
            </button>
            {renderExtra?.(it)}
          </li>
        ))}
      </ul>
      )}
      {showUndo && (
        <button
          type="button"
          ref={undoButton}
          className={`${chipClass} border border-border bg-background`}
          onClick={undo}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); } }}
        >
          Undo {last?.kind === "dismiss" ? "dismissal" : "add"} of {last?.item.label}
        </button>
      )}
      <p className="sr-only" aria-live="polite" role="status">{announce}</p>
    </div>
  );
};

export default SuggestionStrip;
