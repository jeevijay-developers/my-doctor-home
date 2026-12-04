import { Clock } from "lucide-react";
import type { MrTrialEnding } from "@/hooks/useMrReferral";

const reminderLink = (t: MrTrialEnding) =>
  `https://wa.me/${t.phone}?text=${encodeURIComponent(
    `Hello Dr. ${t.doctorName.replace(/^dr\.?\s+/i, "")}, your Doctylia free trial ends soon. Publish your booking page to keep getting appointments.`,
  )}`;

const ActionNeededCard = ({ items }: { items: MrTrialEnding[] }) => (
  <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
    <div className="flex items-center gap-2">
      <Clock className="h-5 w-5 text-[#B45309]" aria-hidden="true" />
      <h2 className="font-heading text-lg font-bold text-[#0D1B6E]">Action needed</h2>
      {items.length > 0 && (
        <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-xs font-semibold text-[#92400E]">{items.length}</span>
      )}
    </div>
    {items.length === 0 ? (
      <p className="mt-3 text-sm text-slate-600">Nothing needs your attention right now.</p>
    ) : (
      <>
        <p className="mt-1 text-sm text-slate-600">
          These trials end soon and the doctor hasn't published their page yet. A quick call helps them convert.
        </p>
        <ul className="mt-3 space-y-3">
          {items.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] p-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#0D1B6E]">{t.doctorName}</div>
                <div className="text-xs text-slate-600">
                  {t.specialty} · {t.city} · trial ends in {t.daysLeft} {t.daysLeft === 1 ? "day" : "days"}
                </div>
              </div>
              <a
                href={reminderLink(t)}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md border border-[#1565C0] px-3 py-2 text-sm font-medium text-[#1565C0] hover:bg-[#E8F1FC]"
              >
                Send WhatsApp reminder
              </a>
            </li>
          ))}
        </ul>
      </>
    )}
  </div>
);

export default ActionNeededCard;
