import { useCallback, useEffect, useRef, useState } from "react";

// The app uses <BrowserRouter> (not a data router), so react-router's useBlocker is unavailable.
// Coverage:
//  - `beforeunload` (tab close, reload, typed URL) while `dirty`;
//  - `guard(action)`: wrap an in-app leave action (tab switch, Cancel, close). When dirty it is held
//    until the user confirms through `pendingLeave` / `confirmLeave` / `cancelLeave` (render an AlertDialog);
//  - `requestNavigation(proceed)` (module level): lets chrome outside the page (the admin sidebar)
//    route its navigation through the top-most dirty page's own guard dialog.
// NOT covered: browser Back/Forward. Under BrowserRouter a popstate cannot be cancelled or deferred
// without breaking history, so it is intentionally left alone.

type GuardFn = (action: () => void) => void;

// Dirty hook instances, oldest first. Only mounted instances with `dirty === true` are present.
const dirtyGuards: Array<{ current: GuardFn }> = [];

/** True when at least one mounted page has unsaved changes. */
export function hasDirtyGuards(): boolean {
  return dirtyGuards.length > 0;
}

/**
 * Run `proceed` now when nothing is dirty (returns true). Otherwise hand it to the top-most dirty
 * page's guard so that page's confirmation dialog opens, and return false; `proceed` then runs only
 * if the user confirms.
 */
export function requestNavigation(proceed: () => void): boolean {
  const top = dirtyGuards[dirtyGuards.length - 1];
  if (!top) {
    proceed();
    return true;
  }
  top.current(proceed);
  return false;
}

export function useUnsavedChangesGuard(dirty: boolean, options: { warnOnUnload?: boolean } = {}) {
  const { warnOnUnload = true } = options;
  const [pending, setPending] = useState<(() => void) | null>(null);

  useEffect(() => {
    if (!dirty || !warnOnUnload) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, warnOnUnload]);

  const guard = useCallback((action: () => void) => {
    if (dirty) setPending(() => action);
    else action();
  }, [dirty]);

  // Registry entry holds a ref so it always calls the latest guard without re-registering.
  const guardRef = useRef<GuardFn>(guard);
  guardRef.current = guard;

  useEffect(() => {
    if (!dirty) return;
    dirtyGuards.push(guardRef);
    return () => {
      const i = dirtyGuards.indexOf(guardRef);
      if (i >= 0) dirtyGuards.splice(i, 1);
    };
  }, [dirty]);

  const confirmLeave = useCallback(() => {
    const action = pending;
    setPending(null);
    action?.();
  }, [pending]);

  const cancelLeave = useCallback(() => setPending(null), []);

  return { guard, pendingLeave: pending !== null, confirmLeave, cancelLeave };
}
