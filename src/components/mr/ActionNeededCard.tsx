import { Clock } from "lucide-react";
import type { MrTrialEnding } from "@/hooks/useMrReferral";

const reminderLink = (t: MrTrialEnding) =>
  `https://wa.me/${t.phone}?text=${encodeURIComponent(
    `Hello Dr. ${t.doctorName.replace(/^dr\.?\s+/i, "")}, your Doctylia free trial ends soon. Publish your booking page to keep getting appointments.`,
  )}`;

// Renders nothing while there is nothing to act on, and shows itself again as soon as there are items.
const ActionNeededCard = ({ items }: { items: MrTrialEnding[] }) => {
  if (items.length === 0) return null;
  return (
    <div className="rounded-xl border border-[#E2E8F0] dark:border-border bg-white dark:bg-card p-5">
      <div className="flex items-center gap-2">
        <Clock className="h-5 w-5 text-[#B45309] dark:text-amber-400" aria-hidden="true" />
        <h2 className="font-heading text-lg font-bold text-[#0D1B6E] dark:text-foreground">Action needed</h2>
        <span className="rounded-full bg-[#FEF3C7] dark:bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-[#92400E] dark:text-amber-300">{items.length}</span>
      </div>
      <p className="mt-1 text-sm text-slate-600 dark:text-muted-foreground">
        These trials end soon and the doctor hasn't published their page yet. A quick call helps them convert.
      </p>
      <ul className="mt-3 space-y-3">
        {items.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] dark:border-border p-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#0D1B6E] dark:text-foreground">{t.doctorName}</div>
              <div className="text-xs text-slate-600 dark:text-muted-foreground">
                {t.specialty} · {t.city} · trial ends in {t.daysLeft} {t.daysLeft === 1 ? "day" : "days"}
              </div>
            </div>
            <a
              href={reminderLink(t)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-[#1565C0] dark:border-royal px-3 py-2 text-sm font-medium text-[#1565C0] dark:text-royal hover:bg-[#E8F1FC] dark:hover:bg-accent"
            >
              Send WhatsApp reminder
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ActionNeededCard;
