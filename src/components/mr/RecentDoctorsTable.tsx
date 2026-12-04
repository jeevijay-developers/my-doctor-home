import { Link } from "react-router-dom";
import type { MrInvite } from "@/hooks/useMrInvites";
import StatusPill from "./StatusPill";

const planLabel = (p: MrInvite["suggested_plan"]) => `${p === "premium" ? "Premium" : "Pro"} (suggested)`;
const pill = (i: MrInvite) => (i.effective_status === "expired" ? "expired" : "invited");

// Latest invites. Cycle and "This month" stay "—" until doctors sign up and pay.
const RecentDoctorsTable = ({ invites, loading }: { invites: MrInvite[]; loading: boolean }) => (
  <div className="rounded-xl border border-[#E2E8F0] bg-white p-5" aria-busy={loading || undefined}>
    <div className="mb-3 flex items-center justify-between">
      <h2 className="font-heading text-lg font-bold text-[#0D1B6E]">Recent doctors</h2>
      {invites.length > 0 && (
        <Link to="/mr/doctors" className="text-sm font-medium text-[#1565C0] hover:underline">
          View all
        </Link>
      )}
    </div>

    {invites.length === 0 ? (
      <p className="text-sm text-slate-600">
        {loading ? "Loading…" : "No doctors yet. Add your first doctor to get started."}
      </p>
    ) : (
      <>
        <table className="hidden w-full text-left text-sm md:table">
          <thead>
            <tr className="border-b border-[#E2E8F0] text-slate-600">
              {["Doctor", "City", "Plan", "Status", "Cycle", "This month"].map((h) => (
                <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {invites.map((i) => (
              <tr key={i.id} className="border-b border-[#E2E8F0] last:border-0">
                <td className="py-3 pr-3">
                  <div className="font-semibold text-[#0D1B6E]">{i.doctor_name}</div>
                  <div className="text-xs text-slate-600">{i.specialty}</div>
                </td>
                <td className="py-3 pr-3 text-slate-800">{i.city}</td>
                <td className="py-3 pr-3 text-slate-600">{planLabel(i.suggested_plan)}</td>
                <td className="py-3 pr-3"><StatusPill status={pill(i)} /></td>
                <td className="py-3 pr-3 text-slate-600">—</td>
                <td className="py-3 text-slate-600">—</td>
              </tr>
            ))}
          </tbody>
        </table>

        <ul className="space-y-2 md:hidden">
          {invites.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-2 rounded-lg border border-[#E2E8F0] p-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[#0D1B6E]">{i.doctor_name}</div>
                <div className="text-xs text-slate-600">{i.specialty} · {i.city}</div>
                <div className="text-xs text-slate-600">{planLabel(i.suggested_plan)}</div>
              </div>
              <StatusPill status={pill(i)} />
            </li>
          ))}
        </ul>
      </>
    )}
  </div>
);

export default RecentDoctorsTable;
