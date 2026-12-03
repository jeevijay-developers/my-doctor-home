import { useState } from "react";
import { ScanLine } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScanButton } from "./BarcodeCameraDialog";

export type ScanMessage = { tone: "ok" | "warn"; text: string };

/** Scan field (USB scanner or typed code + Enter) with a camera button and a polite status line. */
export function ScanBar({
  id,
  label = "Scan barcode",
  onCode,
  message,
  autoFocus,
}: {
  id: string;
  label?: string;
  onCode: (code: string) => void;
  message: ScanMessage | null;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const submit = (raw: string) => {
    setText("");
    const code = raw.trim();
    if (code) onCode(code);
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <div className="relative flex-1">
          <ScanLine className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id={id}
            data-scan-target
            autoFocus={autoFocus}
            autoComplete="off"
            className="pl-9"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Scan, or type the code and press Enter"
          />
        </div>
        <ScanButton onScan={submit} />
      </form>
      <div role="status" aria-live="polite" className="min-h-5 text-sm">
        {message && <span className={message.tone === "ok" ? "text-success" : "text-warning"}>{message.text}</span>}
      </div>
    </div>
  );
}
