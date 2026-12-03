import type { ReactNode } from "react";
import { Download } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

interface Props {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  empty: boolean;
  emptyText?: string;
  /** Export buttons: label + handler. */
  exports?: { label: string; onClick: () => void }[];
  note?: string;
  controls?: ReactNode;
  children: ReactNode;
}

/** Shared frame for a report tab: controls and export on top, then loading / error with retry / empty / content. */
const ReportShell = ({ loading, error, onRetry, empty, emptyText = "No data for this date range.", exports = [], note, controls, children }: Props) => (
  <div className="space-y-3 pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">{controls}</div>
      <div className="flex flex-wrap gap-2">
        {exports.map((e) => (
          <Button key={e.label} size="sm" variant="outline" onClick={e.onClick} disabled={loading || !!error || empty}>
            <Download className="h-4 w-4 mr-1" />{e.label}
          </Button>
        ))}
      </div>
    </div>
    {note && <p className="text-xs text-muted-foreground">{note}</p>}
    {error ? (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
        </AlertDescription>
      </Alert>
    ) : loading ? (
      <p className="text-sm text-muted-foreground py-6 text-center" role="status">Loading...</p>
    ) : empty ? (
      <p className="text-sm text-muted-foreground py-6 text-center">{emptyText}</p>
    ) : children}
  </div>
);

export default ReportShell;
