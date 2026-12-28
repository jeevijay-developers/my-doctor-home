import { ArrowLeft } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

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
  backHref?: string;
  backLabel?: string;
  /** The page shows Cancel/Save elsewhere (the bottom bar on phones): render no buttons here, so Save exists once. */
  hideActions?: boolean;
};

/** Sticky page header. Cancel and Save show from lg up; below that the bottom action bar carries them. */
const RxPageHeader = ({
  title = "New prescription", subtitle, onBack, backHref = "/admin/prescriptions", backLabel = "Back to prescriptions", hideActions = false, onCancel, onSave, saveDisabled, saving,
  saveLabel = "Save Prescription", savingLabel = "Saving...", "aria-describedby": describedBy,
}: Props) => (
  <header className="sticky top-0 z-20 -mx-4 border-b bg-background px-4 py-3 sm:-mx-6 sm:px-6">
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <a
          href={backHref}
          aria-label={backLabel}
          title={backLabel}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-9 shrink-0 px-2")}
          onClick={(e) => {
            if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onBack();
          }}
        >
          <ArrowLeft className="h-4 w-4 sm:mr-1" aria-hidden /> <span className="hidden sm:inline">{backLabel}</span>
        </a>
        <div className="min-w-0">
          <h1 className="font-heading text-xl font-semibold leading-tight">{title}</h1>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {!hideActions && <div className="hidden lg:flex items-center gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="button" onClick={onSave} disabled={saveDisabled || saving} aria-describedby={describedBy}>
          {saving ? savingLabel : saveLabel}
        </Button>
      </div>}
    </div>
  </header>
);

export default RxPageHeader;
