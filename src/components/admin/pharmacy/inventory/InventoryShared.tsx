import type { SelectHTMLAttributes } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { INVENTORY_PAGE_SIZE } from "@/lib/pharmacy/inventoryList";
import type { ExpiryStatus } from "@/lib/pharmacy/inventory";
import { cn } from "@/lib/utils";


const EXPIRY_STYLE: Record<ExpiryStatus, { label: string; className: string }> = {
  expired: { label: "Expired - cannot be sold", className: "bg-destructive text-destructive-foreground" },
  critical: { label: "Expires within 30 days", className: "bg-destructive/15 text-destructive" },
  warning: { label: "Expires within 90 days", className: "bg-warning/20 text-warning" },
  ok: { label: "OK", className: "bg-success/15 text-success" },
};

export const ExpiryBadge = ({ status }: { status: ExpiryStatus }) => (
  <Badge variant="outline" className={`border-transparent ${EXPIRY_STYLE[status].className}`}>{EXPIRY_STYLE[status].label}</Badge>
);

export const Pill = ({ tone, children }: { tone: "warning" | "danger" | "muted"; children: string }) => (
  <Badge
    variant="outline"
    className={cn("ml-2 border-transparent",
      tone === "warning" && "bg-warning/20 text-warning",
      tone === "danger" && "bg-destructive/15 text-destructive",
      tone === "muted" && "bg-muted text-muted-foreground")}
  >
    {children}
  </Badge>
);

/** A plain <select>: accessible, works on every phone, and needs no popper in tests. */
export const NativeSelect = ({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select
    {...props}
    className={cn("h-10 rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", className)}
  />
);

export const Pager = ({ page, total, loading, onPage, pageSize = INVENTORY_PAGE_SIZE }: { page: number; total: number; loading: boolean; onPage: (p: number) => void; pageSize?: number }) => {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : page * pageSize + 1;
  const last = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>{total === 0 ? (loading ? "Loading..." : "") : `Showing ${first}-${last} of ${total.toLocaleString("en-IN")}`}</span>
      {pageCount > 1 && (
        <span className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page === 0 || loading} onClick={() => onPage(page - 1)}>Previous</Button>
          <span>Page {page + 1} of {pageCount}</span>
          <Button size="sm" variant="outline" disabled={page + 1 >= pageCount || loading} onClick={() => onPage(page + 1)}>Next</Button>
        </span>
      )}
    </div>
  );
};

export const Empty = ({ children }: { children: string }) => <p className="text-sm text-muted-foreground py-6 text-center">{children}</p>;
