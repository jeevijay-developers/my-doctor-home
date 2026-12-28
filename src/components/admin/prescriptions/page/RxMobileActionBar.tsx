import { Button } from "@/components/ui/button";
import type { RxActionProps } from "./RxPageHeader";

type Props = RxActionProps & {
  safetyChecking?: boolean;
  safetyAlerts?: number;
  /** Alerts that still need a typed reason before the slip can be saved. */
  reasonsNeeded?: number;
};

/** Bottom bar for screens below lg. The header's buttons are hidden there, so exactly one Save is reachable. */
const RxMobileActionBar = ({
  onCancel, onSave, saveDisabled, saving, saveLabel = "Save Prescription", savingLabel = "Saving...",
  safetyChecking, safetyAlerts = 0, reasonsNeeded = 0, "aria-describedby": describedBy,
}: Props) => {
  const chip = safetyChecking
    ? <p className="text-xs text-muted-foreground" role="status">Checking safety…</p>
    : (safetyAlerts > 0 || reasonsNeeded > 0)
      ? (
        <p role="status" className={reasonsNeeded > 0 ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
          Safety: {safetyAlerts} {safetyAlerts === 1 ? "alert" : "alerts"}, {reasonsNeeded} {reasonsNeeded === 1 ? "reason" : "reasons"} needed
        </p>
      )
      : null;
  return (
    <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t bg-background p-3 pb-[env(safe-area-inset-bottom)]">
      {chip && <div className="mb-2">{chip}</div>}
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>Cancel</Button>
        <Button type="button" className="flex-1" onClick={onSave} disabled={saveDisabled || saving} aria-describedby={describedBy}>
          {saving ? savingLabel : saveLabel}
        </Button>
      </div>
    </div>
  );
};

export default RxMobileActionBar;
