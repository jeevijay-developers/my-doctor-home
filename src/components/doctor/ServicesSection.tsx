import { useId, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronDown, Clock } from "lucide-react";
import { displayPrice, serviceType } from "@/lib/doctorSite/services";
import { isOnlineConsultationOffered, servicesWithoutOnlineWhenOff } from "@/lib/doctorSite/onlineConsultation";
import { servicesForDoctor } from "@/lib/doctorSite/practitionerPage";
import type { DoctorSubject } from "@/lib/doctorSite/practitionerSubject";
import { useDoctorData } from "@/contexts/DoctorContext";
import { FEATURE_KEYS } from "@/lib/features";
import { formatDoctorName } from "@/lib/seo/doctorSeo";
import { dsCn } from "./ui/dsCn";
import type { Tables } from "@/integrations/supabase/types";
import DsButton from "./ui/DsButton";
import SectionHeader from "./ui/SectionHeader";
import { bookNow } from "./siteActions";
import { SELECT_DOCTOR_EVENT } from "./DoctorsSection";
import { DUR, EASE, staggerDelay } from "./motion/tokens";

type Service = Tables<"services">;

const INITIAL_VISIBLE = 6;
const LONG_DESCRIPTION = 140;

type RowProps = {
  index: number;
  name: string;
  description?: string | null;
  type: string | null | undefined;
  duration: number | null | undefined;
  price: number | null;
  /** Multi-doctor only: names of the doctors this service is limited to (omitted = every doctor). */
  offeredBy?: string[];
  onBook: () => void;
};

const ServiceRow = ({ index, name, description, type, duration, price, offeredBy, onBook }: RowProps) => {
  const [open, setOpen] = useState(false);
  const descId = useId();
  const kind = serviceType(type);
  const isLong = (description?.length ?? 0) > LONG_DESCRIPTION;

  return (
    <motion.li
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: DUR.medium, ease: EASE.out, delay: staggerDelay(index) }}
      className="group relative grid grid-cols-[auto_1fr] gap-x-4 border-t border-ds-line py-6 last:border-b sm:gap-x-6 md:grid-cols-[3rem_1fr_auto] md:items-center md:py-7"
    >
      <span aria-hidden="true" className="pt-1 font-ds-display text-[1.0625rem] italic text-ds-ink-3 ds-tabular md:pt-0">
        {String(index + 1).padStart(2, "0")}
      </span>

      <div className="min-w-0">
        <h3 className="font-ds-display text-ds-h3 font-medium text-ds-ink">{name}</h3>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-ds-small text-ds-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <kind.Icon aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
            {kind.label}
          </span>
          {Number(duration) > 0 && (
            <span className="inline-flex items-center gap-1.5 ds-tabular">
              <Clock aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
              {duration} min
            </span>
          )}
          {price !== null && <span className="font-semibold text-ds-ink ds-tabular">₹{price.toLocaleString("en-IN")}</span>}
        </p>
        {offeredBy && offeredBy.length > 0 && (
          <p className="mt-1 text-ds-small text-ds-ink-2">Offered by {offeredBy.join(", ")}</p>
        )}
        {description && (
          <div className="mt-3 max-w-[62ch]">
            <p id={descId} className={`text-ds-body text-ds-ink-2 ${open || !isLong ? "" : "line-clamp-2"}`}>
              {description}
            </p>
            {isLong && (
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-controls={descId}
                className="mt-1 inline-flex min-h-11 items-center gap-1 text-ds-small font-medium text-ds-accent-ink underline-offset-4 hover:underline"
              >
                {open ? "Show less" : "Read more"}
                <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-ds-2 ${open ? "rotate-180" : ""}`} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="col-start-2 mt-4 md:col-start-3 md:mt-0">
        <DsButton variant="secondary" onClick={onBook} className="group/btn w-full sm:w-auto" aria-label={`Book ${name}`}>
          Book
          <ArrowRight aria-hidden="true" className="h-4 w-4 transition-transform duration-ds-2 ease-ds-out group-hover/btn:translate-x-1" strokeWidth={2} />
        </DsButton>
      </div>
    </motion.li>
  );
};

/**
 * `subject` lists only what ONE doctor of a team clinic offers (same rule the booking enforces), at
 * their own fee, and books with that doctor; without it this is the clinic-wide list, unchanged.
 */
const ServicesSection = ({ subject }: { subject?: DoctorSubject }) => {
  const ctx = useDoctorData();
  const { services, hasFeature, isMultiDoctor, isTeamClinic, practitioners, bookablePractitioners, servicePractitioners } = ctx;
  const { profile, settings } = subject ?? ctx;
  const team = !subject && isTeamClinic === true;
  const [showAll, setShowAll] = useState(false);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  // Online services (rows and the built-in row) follow the doctor's dashboard switch, the plan and the doctor's online booking.
  const onlineAllowed = isOnlineConsultationOffered({
    showOnlineConsultation: settings?.show_online_consultation,
    featureEnabled: hasFeature?.(FEATURE_KEYS.ONLINE_CONSULTATION) === true,
    doctorOnlineBooking: subject ? subject.onlineBooking : undefined,
  });
  const allServices = subject
    ? servicesForDoctor((services ?? []) as Service[], servicePractitioners, subject.doctorId, onlineAllowed)
    : servicesWithoutOnlineWhenOff((services ?? []) as Service[], onlineAllowed);
  // Team clinics: a service with no mapping rows is offered by every doctor; otherwise only by those mapped.
  const offeredBy = (serviceId: string, doctor: string) => {
    const rows = (servicePractitioners ?? []).filter((m) => m.service_id === serviceId);
    return rows.length === 0 || rows.some((m) => m.practitioner_id === doctor);
  };
  const doctors = team ? practitioners ?? [] : [];
  const showDoctorFilter = team && doctors.length >= 2;
  const list = showDoctorFilter && doctorId ? allServices.filter((service) => offeredBy(service.id, doctorId)) : allServices;
  const visible = showAll ? list : list.slice(0, INITIAL_VISIBLE);

  const online = onlineAllowed;
  const onlineFee = Number(settings?.online_fee) > 0 ? Number(settings.online_fee) : null;

  // Multi-doctor clinics only: a service limited to some doctors says which (unmapped = every doctor).
  const offeredByNames = (serviceId: string): string[] | undefined => {
    if (subject || (!isMultiDoctor && !team)) return undefined;
    const ids = new Set((servicePractitioners ?? []).filter((m) => m.service_id === serviceId).map((m) => m.practitioner_id));
    if (ids.size === 0) return undefined;
    return ((team ? practitioners : bookablePractitioners) ?? []).filter((p) => ids.has(p.id)).map((p) => p.display_name);
  };

  // Same event as before: BookingWidget preselects the service (and its visit type).
  const book = (service: Partial<Service>) => {
    if (subject) window.dispatchEvent(new CustomEvent(SELECT_DOCTOR_EVENT, { detail: { id: subject.doctorId } }));
    window.dispatchEvent(new CustomEvent("doctylia:select-service", { detail: service }));
    bookNow();
  };

  // No services added yet: the booking widget still sells a plain consultation, so list exactly that
  // (the doctor's own consultation fee and slot length; nothing invented, price omitted if unset).
  const defaultFee = Number(profile?.consultation_fee) > 0 ? Number(profile.consultation_fee) : null;
  const defaultDuration = Number(settings?.slot_duration_minutes) || null;

  return (
    <section id="services" aria-labelledby="services-heading" className="ds-grain ds-dots bg-ds-paper-2 py-[4.5rem] md:py-32">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-6 lg:px-8">
        <SectionHeader
          id="services-heading"
          eyebrow="Services"
          title={<>Services &amp; consultations</>}
          intro="Choose a service to book it directly. Prices and visit lengths are set by the clinic."
        />

        {showDoctorFilter && (
          <div role="group" aria-label="Filter services by doctor" className="mt-8 flex flex-wrap gap-2">
            {[{ id: null as string | null, label: "All" }, ...doctors.map((d) => ({ id: d.id as string | null, label: formatDoctorName(d.display_name) }))].map((chip) => (
              <button
                key={chip.id ?? "all"}
                type="button"
                aria-pressed={doctorId === chip.id}
                onClick={() => { setDoctorId(chip.id); setShowAll(false); }}
                className={dsCn(
                  "inline-flex min-h-11 max-w-full items-center rounded-full border px-4 text-ds-body font-medium transition-colors duration-ds-1",
                  doctorId === chip.id ? "border-ds-accent bg-ds-accent-soft text-ds-ink ring-1 ring-ds-accent" : "border-ds-line bg-ds-surface text-ds-ink-2 hover:border-ds-ink/30",
                )}
              >
                <span className="truncate">{chip.label}</span>
              </button>
            ))}
          </div>
        )}
        {showDoctorFilter && (
          <p role="status" aria-live="polite" className="sr-only">
            {list.length === 0 ? "No services listed for this doctor." : `Showing ${list.length} service${list.length === 1 ? "" : "s"}.`}
          </p>
        )}

        <ol className="mt-10 md:mt-14" aria-label="Services">
          {visible.map((service, index) => (
            <ServiceRow
              key={service.id}
              index={index}
              name={service.name?.trim() || "Consultation"}
              description={service.description}
              type={!online && service.type === "both" ? "clinic" : service.type}
              duration={service.duration}
              price={displayPrice(service, profile?.consultation_fee)}
              offeredBy={offeredByNames(service.id)}
              onBook={() => book(service)}
            />
          ))}
          {allServices.length === 0 && (
            <ServiceRow
              index={0}
              name="Clinic consultation"
              description={team ? "See a doctor at the clinic. Pick a time that suits you and book it online." : "See the doctor at the clinic. Pick a time that suits you and book it online."}
              type="clinic"
              duration={defaultDuration}
              price={defaultFee}
              onBook={() => book({ id: undefined, type: "clinic" })}
            />
          )}
          {showDoctorFilter && doctorId && list.length === 0 && (
            <li className="rounded-ds-lg border border-dashed border-ds-line px-6 py-10 text-center text-ds-body text-ds-ink-2">
              No clinic services are listed for this doctor yet. Choose All to see every service.
            </li>
          )}
          {online && (
            <ServiceRow
              index={Math.max(visible.length, allServices.length === 0 ? 1 : 0)}
              name="Online consultation"
              description={team ? "Video consultation from wherever you are. Book a slot, pay online, and join the call from your phone." : "Speak with the doctor by video from wherever you are. Book a slot, pay online, and join the call from your phone."}
              type="online"
              duration={Number(settings?.online_duration) || null}
              price={onlineFee}
              onBook={() => book({ id: undefined, type: "online" })}
            />
          )}
        </ol>

        <AnimatePresence>
          {list.length > INITIAL_VISIBLE && !showAll && (
            <motion.div exit={{ opacity: 0 }} className="mt-8 flex justify-center">
              <DsButton variant="quiet" onClick={() => setShowAll(true)}>
                Show all {list.length} services
                <ChevronDown aria-hidden="true" className="h-4 w-4" />
              </DsButton>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};

export default ServicesSection;
