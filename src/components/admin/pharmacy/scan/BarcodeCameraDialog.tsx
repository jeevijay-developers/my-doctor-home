import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { normalizeScan } from "@/lib/pharmacy/barcode";

// BarcodeDetector is not in the TypeScript DOM lib yet (Chromium / Android only).
interface DetectedBarcode { rawValue: string }
interface BarcodeDetectorLike { detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]> }
type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

const FORMATS = ["ean_13", "ean_8", "upc_a", "code_128", "data_matrix", "qr_code"];
const FALLBACK = "Camera scanning is not available here. Use a USB scanner or type the code.";

export const cameraScanSupported = () =>
  typeof window !== "undefined" &&
  "BarcodeDetector" in window &&
  typeof navigator !== "undefined" &&
  !!navigator.mediaDevices?.getUserMedia;

export function BarcodeCameraDialog({
  open,
  onOpenChange,
  onScan,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScan: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMessage(null);
    if (!cameraScanSupported()) {
      setMessage(FALLBACK);
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    };

    (async () => {
      try {
        const Detector = (window as unknown as { BarcodeDetector: BarcodeDetectorCtor }).BarcodeDetector;
        const detector = new Detector({ formats: FORMATS });
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = s;
        await video.play().catch(() => undefined);
        let busy = false;
        timer = setInterval(async () => {
          if (busy || cancelled || !video.videoWidth) return;
          busy = true;
          try {
            const found = await detector.detect(video);
            const code = found[0] ? normalizeScan(found[0].rawValue) : "";
            if (code && !cancelled) {
              cancelled = true;
              stop();
              onScanRef.current(code);
              onOpenChange(false);
            }
          } catch {
            /* a failed frame is ignored; the next tick tries again */
          } finally {
            busy = false;
          }
        }, 250);
      } catch {
        if (!cancelled) setMessage(FALLBACK);
      }
    })();

    return () => {
      cancelled = true;
      stop();
    };
  }, [open, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Scan with camera</DialogTitle>
          <DialogDescription>Hold the barcode inside the frame. It is read automatically.</DialogDescription>
        </DialogHeader>
        {message ? (
          <p role="alert" className="text-sm text-muted-foreground py-6 text-center">{message}</p>
        ) : (
          <div className="relative overflow-hidden rounded-md bg-black aspect-[4/3]">
            <video ref={videoRef} playsInline muted className="h-full w-full object-cover" aria-label="Camera preview" />
            <div aria-hidden className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 -translate-y-1/2 bg-teal-bright/80" />
          </div>
        )}
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Camera icon button that opens the camera scanner and hands the code to onScan. */
export function ScanButton({ onScan, label = "Scan with camera", disabled }: { onScan: (code: string) => void; label?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="icon" aria-label={label} title={label} disabled={disabled} onClick={() => setOpen(true)}>
        <Camera className="h-4 w-4" />
      </Button>
      <BarcodeCameraDialog open={open} onOpenChange={setOpen} onScan={onScan} />
    </>
  );
}
