import { BadgeCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { VERIFIED_BADGE_TEXT, type VerificationStatus } from "@/lib/doctorVerification";

type Props = { status?: VerificationStatus | string | null; className?: string; compact?: boolean; variant?: "admin" | "site" };

// Renders only for a manually verified registration. The wording says who checked it: our team
// reviewed the registration details, it is not a government or council verification.
const VerifiedBadge = ({ status, className, compact, variant = "admin" }: Props) => {
  if (status !== "verified") return null;
  return (
    <span
      data-testid="verified-badge"
      title="Our team checked this doctor's medical registration details."
      className={cn(
        "inline-flex items-center gap-1 rounded-full",
        variant === "site"
          ? "border border-ds-live/25 bg-ds-live/[0.07] px-3 py-1 text-ds-label font-medium text-ds-live"
          : "bg-success/15 px-2 py-0.5 text-xs font-medium text-success",
        className,
      )}
    >
      <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
      {compact ? "Verified" : VERIFIED_BADGE_TEXT}
    </span>
  );
};

export default VerifiedBadge;
