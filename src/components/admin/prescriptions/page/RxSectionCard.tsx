import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  icon?: ReactNode;
  hint?: string;
  className?: string;
  children: ReactNode;
};

/** One titled block of the new-prescription page. Also the `renderSection` of TemplateFormFields. */
const RxSectionCard = ({ title, icon, hint, className, children }: Props) => (
  <Card className={cn("shadow-none border-border/60", className)}>
    <CardHeader className="p-4 pb-2">
      <CardTitle className="flex items-center gap-2 font-heading text-base">
        {icon}
        {title}
      </CardTitle>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </CardHeader>
    <CardContent className="p-4 pt-2 space-y-4">{children}</CardContent>
  </Card>
);

export default RxSectionCard;
