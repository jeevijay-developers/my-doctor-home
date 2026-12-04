import type { LucideIcon } from "lucide-react";

const MrComingSoon = ({ icon: Icon, title, line }: { icon: LucideIcon; title: string; line: string }) => (
  <div className="rounded-xl border border-border bg-white p-10 text-center shadow-sm">
    <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#F0F7FF]">
      <Icon className="h-7 w-7 text-royal" aria-hidden="true" />
    </div>
    <h2 className="font-heading text-lg font-bold text-navy">{title}</h2>
    <p className="mt-1 text-sm text-muted-foreground">{line}</p>
    <p className="mt-3 text-xs font-medium uppercase tracking-wide text-royal">Coming soon</p>
  </div>
);

export default MrComingSoon;
