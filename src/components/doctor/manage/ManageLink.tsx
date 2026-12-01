import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { useManageDialog, type ManagePrefill } from "./ManageDialogContext";

type Props = {
  /** `/dr/:slug/manage` (optionally with #token=...&phone=...): where the link goes if no dialog is mounted. */
  to: string;
  prefill?: ManagePrefill;
  onNavigate?: () => void;
  /** Wait this long before opening (a closing drawer needs to release its scroll lock first). */
  delayMs?: number;
  className?: string;
  children: ReactNode;
};

/**
 * "My appointment": opens the dialog on the doctor's site. A real link underneath, so a
 * middle-click, "open in new tab" and pages without the dialog (the blog) still work.
 */
const ManageLink = ({ to, prefill, onNavigate, delayMs = 0, className, children }: Props) => {
  const manage = useManageDialog();
  const inRouter = useInRouterContext();
  if (!manage) {
    // No dialog on this page (the blog): a normal link; a plain anchor where there is no router.
    return inRouter ? (
      <Link to={to} onClick={onNavigate} className={className}>
        {children}
      </Link>
    ) : (
      <a href={to} onClick={onNavigate} className={className}>
        {children}
      </a>
    );
  }
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        // Let the browser handle new-tab / new-window clicks.
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onNavigate?.();
        if (delayMs > 0) window.setTimeout(() => manage.open(prefill), delayMs);
        else manage.open(prefill);
      }}
    >
      {children}
    </a>
  );
};

export default ManageLink;
