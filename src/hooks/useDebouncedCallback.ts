import { useEffect, useMemo, useRef } from "react";

export interface DebouncedFn {
  (): void;
  /** Drop a pending call without running it. */
  cancel: () => void;
}

/**
 * Returns a stable function that runs `fn` once, `delayMs` after the LAST call (a burst of
 * calls is one trailing run). Always calls the latest `fn`; a pending call is cancelled on
 * unmount. `shouldSkip` (optional) is checked when the timer fires, e.g. to skip while the
 * tab is hidden.
 */
export function useDebouncedCallback(
  fn: () => void,
  delayMs: number,
  shouldSkip?: () => boolean,
): DebouncedFn {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const skipRef = useRef(shouldSkip);
  skipRef.current = shouldSkip;
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const debounced = useMemo(() => {
    const d = (() => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        if (skipRef.current?.()) return;
        fnRef.current();
      }, delayMs);
    }) as DebouncedFn;
    d.cancel = () => {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    };
    return d;
  }, [delayMs]);

  useEffect(() => () => debounced.cancel(), [debounced]);
  return debounced;
}
