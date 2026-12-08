export type MrPillStatus = "paying" | "trial" | "signed_up" | "invited" | "expired" | "live" | "onboarding";

const STYLES: Record<MrPillStatus, { label: string; cls: string }> = {
  paying: { label: "Paying", cls: "bg-[#D1FAE5] text-[#065F46]" },
  trial: { label: "Trial", cls: "bg-[#FEF3C7] text-[#92400E]" },
  signed_up: { label: "Signed up", cls: "bg-[#E0F7FA] text-[#00626F]" },
  invited: { label: "Invited", cls: "bg-[#E8F1FC] text-[#1565C0]" },
  expired: { label: "Expired", cls: "bg-slate-100 text-slate-600" },
  live: { label: "Live", cls: "bg-[#D1FAE5] text-[#065F46]" },
  onboarding: { label: "Onboarding", cls: "bg-[#E8F1FC] text-[#1565C0]" },
};

const StatusPill = ({ status }: { status: MrPillStatus }) => {
  const s = STYLES[status];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span>;
};

export default StatusPill;
