import { useRef } from "react";
import type { WebSettings } from "./types";

// Returns an object holding only `keys` of `settings`, with the SAME identity until one of those values
// changes, so a memoised section does not re-render when an unrelated setting is edited.
export function useSettingsSlice(settings: WebSettings, keys: readonly string[]): WebSettings {
  const ref = useRef<WebSettings | null>(null);
  const prev = ref.current;
  if (prev && keys.every((k) => Object.is(prev[k], settings[k]))) return prev;
  const next: WebSettings = {};
  for (const k of keys) next[k] = settings[k];
  ref.current = next;
  return next;
}
