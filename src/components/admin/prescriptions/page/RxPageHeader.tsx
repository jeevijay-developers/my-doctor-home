import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

export type RxActionProps = {
  onCancel: () => void;
  onSave: () => void;
  saveDisabled?: boolean;
  saving?: boolean;
  /** Button text; exactly this string, so tests and screen readers find "Save Prescription". */
  saveLabel?: string;
  savingLabel?: string;
  "aria-describedby"?: string;
};

type Props = RxActionProps & {
  title?: string;
  subtitle?: string;
  onBack: () => void;
};

/** Sticky page header. Cancel and Save show from lg up; below that the bottom action bar carries them. */
const RxPageHeader = ({
  title = "New prescription", subtitle, onBack, onCancel, onSave, saveDisabled, saving,
  saveLabel = "Save Prescription", savingLabel = "Saving...", "aria-describedby": describedBy,
}: Props) => (
  <header className="sticky top-0 z-20 -mx-4 border-b bg-background px-4 py-3 sm:-mx-6 sm:px-6">
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Button type="button" variant="ghost" size="sm" className="h-9 shrink-0 px-2" onClick={onBack}>
          <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> Back
        </Button>
        <div className="min-w-0">
          <h1 className="font-heading text-xl font-semibold leading-tight">{title}</h1>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      <div className="hidden lg:flex items-center gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="button" onClick={onSave} disabled={saveDisabled || saving} aria-describedby={describedBy}>
          {saving ? savingLabel : saveLabel}
        </Button>
      </div>
    </div>
  </header>
);

export default RxPageHeader;
