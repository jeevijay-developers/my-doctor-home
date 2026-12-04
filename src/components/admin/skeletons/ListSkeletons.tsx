import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder stat cards shown while a page's first load is in flight. */
export const StatCardsSkeleton = ({ count = 3 }: { count?: number }) => (
  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4" data-testid="stat-cards-skeleton">
    {Array.from({ length: count }).map((_, i) => (
      <Card key={i} className="border-border/60 shadow-none">
        <CardContent className="p-5 space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-7 w-32" />
        </CardContent>
      </Card>
    ))}
  </div>
);

/** Placeholder rows for a table or list. */
export const TableRowsSkeleton = ({ rows = 6 }: { rows?: number }) => (
  <div className="space-y-3" data-testid="rows-skeleton">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="flex items-center gap-4">
        <Skeleton className="h-9 w-9 rounded-full shrink-0" />
        <Skeleton className="h-4 flex-1" />
        <Skeleton className="h-4 w-20 hidden sm:block" />
        <Skeleton className="h-4 w-16" />
      </div>
    ))}
  </div>
);

/** Error banner with a Retry button. */
export const LoadErrorAlert = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <div role="alert" className="flex items-center justify-between gap-3 flex-wrap rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
    <span className="text-destructive">{message}</span>
    <button type="button" onClick={onRetry} className="rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted">
      Retry
    </button>
  </div>
);
