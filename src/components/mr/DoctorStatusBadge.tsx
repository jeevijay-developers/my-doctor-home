import { statusBadgeOf, statusDetail, type StatusFields } from "@/lib/mrDoctorStatus";

// The one status pill for a doctor, with its small lines (trial days left, plan and end date) under it.
const DoctorStatusBadge = ({ doctor, detail = true }: { doctor: StatusFields; detail?: boolean }) => {
  const b = statusBadgeOf(doctor);
  const lines = detail ? statusDetail(doctor) : [];
  return (
    <div className="inline-flex flex-col items-start gap-0.5">
      <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${b.className}`}>{b.label}</span>
      {lines.map((l) => (
        <span key={l} className="text-xs text-slate-600 dark:text-muted-foreground">{l}</span>
      ))}
    </div>
  );
};

export default DoctorStatusBadge;
