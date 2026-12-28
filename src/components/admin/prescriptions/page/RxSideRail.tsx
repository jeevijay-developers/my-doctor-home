import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Right-hand column on lg+ (sticky, scrolls on its own); below lg it disappears and its children flow in the main column. */
const RxSideRail = ({ children, className, label = "Prescription helpers" }: { children: ReactNode; className?: string; label?: string }) => (
  <aside
    aria-label={label}
    className={cn("contents lg:block lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto overscroll-contain lg:space-y-4", className)}
  >
    {children}
  </aside>
);

export default RxSideRail;
