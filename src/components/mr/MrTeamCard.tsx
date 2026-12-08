import type { MrTeamMember } from "@/hooks/useMrReferral";
import { formatIstDate } from "@/lib/istDate";

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");

// No invite button until MR-to-MR invites exist.
const MrTeamCard = ({ team }: { team: MrTeamMember[] }) => (
  <div className="rounded-xl border border-[#E2E8F0] dark:border-border bg-white dark:bg-card p-5">
    <h2 className="font-heading text-lg font-bold text-[#0D1B6E] dark:text-foreground">My MR team</h2>
    {team.length === 0 ? (
      <p className="mt-3 text-sm text-slate-600 dark:text-muted-foreground">Invite other MRs soon.</p>
    ) : (
      <ul className="mt-3 space-y-3">
        {team.map((m) => (
          <li key={m.id} className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E8F1FC] dark:bg-accent text-xs font-bold text-[#1565C0] dark:text-royal" aria-hidden="true">
              {initials(m.name)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-[#0D1B6E] dark:text-foreground">{m.name}</div>
              <div className="text-xs text-slate-600 dark:text-muted-foreground">Joined {formatIstDate(m.joinedAt)}</div>
            </div>
            <span className="text-xs text-slate-600 dark:text-muted-foreground">{m.doctors} {m.doctors === 1 ? "doctor" : "doctors"}</span>
          </li>
        ))}
      </ul>
    )}
  </div>
);

export default MrTeamCard;
