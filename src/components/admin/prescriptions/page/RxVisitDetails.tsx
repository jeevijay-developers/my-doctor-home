import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Props = {
  doctor?: ReactNode;
  template?: ReactNode;
  consult?: ReactNode;
  className?: string;
};

/** Prescribing doctor, template and consultation mode in one row. Slots that are absent drop out. */
const RxVisitDetails = ({ doctor, template, consult, className }: Props) => {
  const slots = [
    ["doctor", doctor], ["template", template], ["consult", consult],
  ].filter(([, node]) => node !== undefined && node !== null && node !== false) as [string, ReactNode][];
  if (slots.length === 0) return null;
  return (
    <Card className={cn("shadow-none border-border/60", className)}>
      <CardContent className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 p-4">
        {slots.map(([key, node]) => <div key={key} className="min-w-0 space-y-1.5">{node}</div>)}
      </CardContent>
    </Card>
  );
};

export default RxVisitDetails;
