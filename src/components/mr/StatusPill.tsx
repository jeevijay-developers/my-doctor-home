export type MrPillStatus = "paying" | "trial" | "signed_up" | "invited" | "expired" | "live" | "onboarding";

const STYLES: Record<MrPillStatus, { label: string; cls: string }> = {
  paying: { label: "Paying", cls: "bg-[#D1FAE5] dark:bg-emerald-500/20 text-[#065F46] dark:text-emerald-300" },
  trial: { label: "Trial", cls: "bg-[#FEF3C7] dark:bg-amber-500/20 text-[#92400E] dark:text-amber-300" },
  signed_up: { label: "Signed up", cls: "bg-[#E0F7FA] dark:bg-cyan-500/20 text-[#00626F] dark:text-cyan-300" },
  invited: { label: "Invited", cls: "bg-[#E8F1FC] dark:bg-accent text-[#1565C0] dark:text-royal" },
  expired: { label: "Expired", cls: "bg-slate-100 dark:bg-muted text-slate-600 dark:text-muted-foreground" },
  live: { label: "Live", cls: "bg-[#D1FAE5] dark:bg-emerald-500/20 text-[#065F46] dark:text-emerald-300" },
  onboarding: { label: "Onboarding", cls: "bg-[#E8F1FC] dark:bg-accent text-[#1565C0] dark:text-royal" },
};

const StatusPill = ({ status }: { status: MrPillStatus }) => {
  const s = STYLES[status];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span>;
};

export default StatusPill;
