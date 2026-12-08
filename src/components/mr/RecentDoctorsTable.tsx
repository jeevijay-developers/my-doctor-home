import { Link } from "react-router-dom";
import type { MrDoctor } from "@/hooks/useMrDoctors";
import DoctorStatusBadge from "./DoctorStatusBadge";

// The latest doctors who signed up with this MR's code. The cycle / this-month commission columns stay out until
// commissions are wired.
const RecentDoctorsTable = ({ doctors, loading }: { doctors: MrDoctor[]; loading: boolean }) => (
  <div className="rounded-xl border border-[#E2E8F0] dark:border-border bg-white dark:bg-card p-5" aria-busy={loading || undefined}>
    <div className="mb-3 flex items-center justify-between">
      <h2 className="font-heading text-lg font-bold text-[#0D1B6E] dark:text-foreground">Recent doctors</h2>
      {doctors.length > 0 && (
        <Link to="/mr/doctors" className="text-sm font-medium text-[#1565C0] dark:text-royal hover:underline">
          View all
        </Link>
      )}
    </div>

    {doctors.length === 0 ? (
      <p className="text-sm text-slate-600 dark:text-muted-foreground">
        {loading ? "Loading…" : "No doctors yet. Share your referral link to get your first doctor."}
      </p>
    ) : (
      <>
        <table className="hidden w-full text-left text-sm md:table">
          <thead>
            <tr className="border-b border-[#E2E8F0] dark:border-border text-slate-600 dark:text-muted-foreground">
              {["Doctor", "City", "Status"].map((h) => (
                <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {doctors.map((d, i) => (
              <tr key={`${d.signed_up_at}-${i}`} className="border-b border-[#E2E8F0] dark:border-border last:border-0">
                <td className="py-3 pr-3">
                  <div className="font-semibold text-[#0D1B6E] dark:text-foreground">{d.full_name || "—"}</div>
                  <div className="text-xs text-slate-600 dark:text-muted-foreground">{d.specialization || "—"}</div>
                </td>
                <td className="py-3 pr-3 text-slate-800 dark:text-foreground">{d.city || "—"}</td>
                <td className="py-3"><DoctorStatusBadge doctor={d} /></td>
              </tr>
            ))}
          </tbody>
        </table>

        <ul className="space-y-2 md:hidden">
          {doctors.map((d, i) => (
            <li key={`${d.signed_up_at}-${i}`} className="flex items-start justify-between gap-2 rounded-lg border border-[#E2E8F0] dark:border-border p-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[#0D1B6E] dark:text-foreground">{d.full_name || "—"}</div>
                <div className="text-xs text-slate-600 dark:text-muted-foreground">{d.specialization || "—"} · {d.city || "—"}</div>
              </div>
              <div className="shrink-0">
                <DoctorStatusBadge doctor={d} />
              </div>
            </li>
          ))}
        </ul>
      </>
    )}
  </div>
);

export default RecentDoctorsTable;
