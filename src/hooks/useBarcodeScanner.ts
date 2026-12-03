import { useCallback, useEffect, useRef, useState } from "react";
import { isLikelyBarcode, normalizeScan } from "@/lib/pharmacy/barcode";

export interface UseBarcodeScannerOptions {
  enabled?: boolean;
  onScan: (code: string) => void;
  /** Max gap between characters of one scan (ms). Human typing is slower. Default 35. */
  maxGapMs?: number;
  /** Idle time after which a burst without Enter counts as complete (ms). Default 100. */
  idleMs?: number;
  /** Minimum characters for a scan. Default 6. */
  minLength?: number;
}

const GS = "\x1d";

const isEditable = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLElement => {
  if (!(el instanceof HTMLElement)) return false;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.isContentEditable;
};

/**
 * Keyboard-wedge barcode detection. USB/Bluetooth scanners type the code like a very fast
 * keyboard, then press Enter. A burst (characters < maxGapMs apart, >= minLength) ended by Enter
 * or by an idle pause is reported through onScan. Slow human typing never qualifies.
 *
 * Focus rules: with no field focused, or a field marked data-scan-target, a scan is captured.
 * Any other input/textarea/select keeps its text and is never hijacked.
 */
export function useBarcodeScanner({ enabled = true, onScan, maxGapMs = 35, idleMs = 100, minLength = 6 }: UseBarcodeScannerOptions) {
  const [lastScan, setLastScan] = useState<string | null>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const emit = useCallback((raw: string) => {
    const code = normalizeScan(raw);
    if (!isLikelyBarcode(code)) return;
    setLastScan(code);
    onScanRef.current(code);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let buffer = "";
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const reset = () => {
      buffer = "";
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      const scanField = target instanceof HTMLElement && target.hasAttribute("data-scan-target");
      if (isEditable(target) && !scanField) {
        reset();
        return;
      }
      const now = Date.now();

      if (e.key === "Enter") {
        if (buffer.length >= minLength && now - last <= maxGapMs * 2) {
          e.preventDefault();
          e.stopPropagation();
          const code = buffer;
          reset();
          emit(code);
        } else {
          reset();
        }
        return;
      }

      // Many scanners send the GS1 separator as Ctrl+]
      const isGs = e.ctrlKey && !e.altKey && !e.metaKey && e.key === "]";
      if (!isGs && (e.ctrlKey || e.metaKey || e.altKey)) {
        reset();
        return;
      }
      const ch = isGs ? GS : e.key;
      if (ch.length !== 1) return; // Shift, arrows etc. do not break a burst
      if (isGs && buffer === "") return;

      if (buffer !== "" && now - last > maxGapMs) buffer = ""; // earlier chars were human typing
      buffer += ch;
      last = now;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (buffer.length >= minLength) {
          const code = buffer;
          reset();
          emit(code);
        } else {
          reset();
        }
      }, idleMs);
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      reset();
    };
  }, [enabled, emit, idleMs, maxGapMs, minLength]);

  return { lastScan };
}
