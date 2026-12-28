import { useEffect, useRef } from "react";

/**
 * Ctrl/Cmd+S calls `handler` instead of the browser's save-page dialog.
 * Ignored while disabled, while a dialog is open, or while focus is in a textarea marked data-no-save-shortcut.
 */
export function useSaveShortcut(handler: () => void, { disabled = false }: { disabled?: boolean } = {}) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (disabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "s") return;
      if (document.querySelector('[role="dialog"]')) return;
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement && active.hasAttribute("data-no-save-shortcut")) return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [disabled]);
}
