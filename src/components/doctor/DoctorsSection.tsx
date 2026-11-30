import { useId, useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { ArrowRight, ChevronDown, Phone, Search } from "lucide-react";
import OptimizedImage from "@/components/shared/OptimizedImage";
import { useDoctorData } from "@/contexts/DoctorContext";
import { clinicPhone, formatQualifications, telHref } from "@/lib/doctorSite/doctorFacts";
import { DOCTOR_FILTER_FROM, DOCTOR_SEARCH_FROM, doctorGridClass, initialsOf } from "@/lib/doctorSite/teamClinic";
import { clinicSiteOptions } from "@/lib/doctorSite/clinicSiteOptions";
import { formatDoctorName } from "@/lib/seo/doctorSeo";
import type { PublicPractitioner } from "@/lib/practitioners/types";
import { practitionerFee } from "@/lib/practitioners/fee";
import DsButton from "./ui/DsButton";
import SectionHeader from "./ui/SectionHeader";
import { dsCn } from "./ui/dsCn";
import { bookNow } from "./siteActions";
import { DUR, EASE, staggerDelay } from "./motion/tokens";
import NextAvailableChip from "./NextAvailableChip";
import { useNextAvailableByDoctor } from "@/hooks/useNextAvailableByDoctor";

/** Event the booking widget listens for: preselect this doctor and open the "When" step. */
export const SELECT_DOCTOR_EVENT = "doctylia:select-doctor";

const secondaryLinkClass =
  "inline-flex h-12 items-center justify-center rounded-full border border-ds-line bg-ds-surface px-5 text-[0.9375rem] font-semibold text-ds-ink " +
  "transition-[background-color,border-color] duration-ds-1 ease-ds-out hover:border-ds-ink/30";

type CardProps = {
  doctor: PublicPractitioner;
  index: number;
  clinicFee: unknown;
  team: boolean;
  /** Team clinics: the clinic's phone, offered when the doctor cannot be booked online. */
  phone?: string;
  /** The doctor's next free slot ("Next: Today 4:30 pm"); only for doctors that can be booked online. */
  nextAvailable?: ReactNode;
};

/** A bio longer than this (or with many line breaks) starts clamped behind "Read more". */
const LONG_BIO_CHARS = 240;
const LONG_BIO_LINES = 4;
const BIO_NEWLINE = "\n";

/** Plain text with the doctor's own line breaks kept (blank-line runs shrink to one blank line). */
export const cleanBio = (raw: string | null | undefined): string =>
  (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const DoctorCard = ({ doctor, index, clinicFee, team, phone, nextAvailable }: CardProps) => {
  const bioId = useId();
  const [bioOpen, setBioOpen] = useState(false);
  const name = formatDoctorName(doctor.display_name);
  const years = Number(doctor.experience_years);
  // Plain text only: the bio is written by the doctor and rendered as a React text node.
  const bio = cleanBio(doctor.bio);
  const longBio = bio.length > LONG_BIO_CHARS || bio.split(BIO_NEWLINE).length > LONG_BIO_LINES;
  const facts = [
    { term: "Qualifications", detail: formatQualifications(doctor.qualifications) },
    { term: "Experience", detail: Number.isFinite(years) && years > 0 ? `${years} year${years === 1 ? "" : "s"} in practice` : "" },
    { term: "Consultation fee", detail: `₹${practitionerFee(doctor, clinicFee)}` },
  ].filter((f) => f.detail);

  const book = () => {
    window.dispatchEvent(new CustomEvent(SELECT_DOCTOR_EVENT, { detail: { id: doctor.id } }));
    bookNow();
  };

  return (
    <motion.li
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: DUR.medium, ease: EASE.out, delay: staggerDelay(index) }}
      className="flex min-w-0 flex-col rounded-ds-lg border border-ds-line bg-ds-surface p-6 shadow-ds-1"
    >
      <div className="flex items-center gap-4">
        {doctor.photo_url ? (
          <OptimizedImage
            src={doctor.photo_url}
            alt=""
            width={144}
            height={144}
            loading="lazy"
            decoding="async"
            className="h-[4.5rem] w-[4.5rem] shrink-0 rounded-full object-cover object-top ring-2 ring-ds-surface"
          />
        ) : (
          <span aria-hidden="true" className="flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center rounded-full bg-ds-accent-soft font-ds-display text-[1.5rem] font-medium text-ds-accent-ink">
            {initialsOf(doctor.display_name) || "Dr"}
          </span>
        )}
        <div className="min-w-0">
          <h3 className="break-words font-ds-display text-ds-h3 font-medium leading-tight text-ds-ink">{name}</h3>
          {doctor.specialization && <p className="mt-1 text-ds-body text-ds-ink-2">{doctor.specialization}</p>}
          {doctor.review_count > 0 && doctor.avg_rating != null && (
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-ds-small text-ds-ink-2">
              <span className="font-medium text-ds-ink ds-tabular">★ {Number(doctor.avg_rating).toFixed(1)}</span>
              <span>{doctor.review_count} review{doctor.review_count === 1 ? "" : "s"}</span>
            </p>
          )}
        </div>
      </div>

      {team && bio && (
        <div className="mt-4">
          <p id={bioId} className={dsCn("whitespace-pre-line break-words text-ds-body text-ds-ink-2", longBio && !bioOpen && "line-clamp-4")}>
            {bio}
          </p>
          {longBio && (
            <button
              type="button"
              onClick={() => setBioOpen((v) => !v)}
              aria-expanded={bioOpen}
              aria-controls={bioId}
              className="mt-1 inline-flex min-h-11 items-center gap-1 text-ds-small font-medium text-ds-accent-ink underline-offset-4 hover:underline"
            >
              {bioOpen ? "Show less" : "Read more"}
              <span className="sr-only"> about {name}</span>
              <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-ds-2 ${bioOpen ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      )}

      {facts.length > 0 && (
        <dl className="mt-5 border-t border-ds-line">
          {facts.map((f) => (
            <div key={f.term} className="flex items-baseline justify-between gap-4 border-b border-ds-line py-2.5">
              <dt className="shrink-0 text-ds-small text-ds-ink-3">{f.term}</dt>
              <dd className="min-w-0 break-words text-right text-ds-body text-ds-ink ds-tabular">{f.detail}</dd>
            </div>
          ))}
        </dl>
      )}

      {nextAvailable && <div className="mt-4 empty:hidden">{nextAvailable}</div>}

      <div className="mt-auto pt-6">
        <div>
          {doctor.bookable ? (
            <DsButton onClick={book} className="group/btn w-full" aria-label={`Book with ${name}`}>
              Book
              <ArrowRight aria-hidden="true" className="h-4 w-4 transition-transform duration-ds-2 ease-ds-out group-hover/btn:translate-x-1" strokeWidth={2} />
            </DsButton>
          ) : team && phone ? (
            <a href={telHref(phone)} className={secondaryLinkClass} aria-label={`Call the clinic to see ${name}`}>
              <Phone aria-hidden="true" className="mr-2 h-4 w-4" strokeWidth={1.75} />
              Call the clinic
            </a>
          ) : (
            <p className="text-ds-body text-ds-ink-2">Online booking is not open for this doctor. Please call the clinic.</p>
          )}
        </div>
        {team && !doctor.bookable && phone && (
          <p className="mt-2 text-ds-small text-ds-ink-2">Online booking is not open for this doctor.</p>
        )}
      </div>
    </motion.li>
  );
};

/**
 * Doctor cards. Multi-doctor clinics get "Choose your doctor"; a team clinic (2+ active doctors)
 * gets "Meet our doctors" right after the hero, with each doctor's full bio (clamped, with Read
 * more), a name search from 9 doctors and a specialty filter from 4. There are no per-doctor pages.
 * Doctors who opted out of the listing (directory_listed = false) get no card (they stay bookable).
 * The section can be hidden (settings.show_doctors = false) and re-worded (doctors_title/subtitle). A single-doctor clinic gets nothing.
 * Each bookable doctor's card shows the next free slot from one shared call (`useNextAvailableByDoctor`);
 * `renderNextAvailable` overrides it.
 */
const DoctorsSection = ({ renderNextAvailable }: { renderNextAvailable?: (doctor: PublicPractitioner) => ReactNode } = {}) => {
  const { profile, settings, practitioners, isMultiDoctor, isTeamClinic } = useDoctorData();
  const team = isTeamClinic === true;
  const [specialty, setSpecialty] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const options = clinicSiteOptions(settings);
  const list = useMemo(() => (practitioners ?? []).filter((d) => d.directory_listed !== false), [practitioners]);
  const showing = options.showDoctors && (isMultiDoctor || team) && list.length > 0;
  const { next, now } = useNextAvailableByDoctor(profile?.id, showing && list.some((d) => d.bookable) && !renderNextAvailable);

  const specialties = useMemo(
    () =>
      [...new Set(list.map((d) => (d.specialization ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [list],
  );

  if (!options.showDoctors || !(isMultiDoctor || team) || list.length === 0) return null;

  const showFilter = list.length >= DOCTOR_FILTER_FROM && specialties.length > 1;
  const showSearch = team && list.length >= DOCTOR_SEARCH_FROM;
  const needle = query.trim().toLowerCase();
  const visible = list
    .filter((d) => !(showFilter && specialty) || (d.specialization ?? "").trim() === specialty)
    .filter((d) => !(showSearch && needle) || formatDoctorName(d.display_name).toLowerCase().includes(needle));
  const phone = clinicPhone(profile);

  const chip = (label: string, on: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={dsCn(
        "inline-flex min-h-11 items-center rounded-full border px-4 text-ds-body font-medium transition-colors duration-ds-1",
        on ? "border-ds-accent bg-ds-accent-soft text-ds-ink ring-1 ring-ds-accent" : "border-ds-line bg-ds-surface text-ds-ink-2 hover:border-ds-ink/30",
      )}
    >
      {label}
    </button>
  );

  return (
    <section id="doctors" aria-labelledby="doctors-heading" className="bg-ds-paper-2 py-[4.5rem] md:py-32">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-6 lg:px-8">
        <SectionHeader
          id="doctors-heading"
          eyebrow="Our doctors"
          title={options.doctorsTitle || (team ? "Meet our doctors" : "Choose your doctor")}
          intro={
            options.doctorsSubtitle ||
            (team
              ? "Read about each doctor, or book straight away and choose a time that suits you."
              : "Pick the doctor you would like to see, then choose a time that suits you.")
          }
        />

        {showSearch && (
          <div className="mt-8 max-w-md">
            <label htmlFor="doctor-search" className="mb-1.5 block text-ds-small font-medium">Search doctors by name</label>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ds-ink-3" strokeWidth={1.75} />
              <input
                id="doctor-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
                className="h-12 w-full rounded-full border border-ds-line bg-ds-surface pl-11 pr-4 text-ds-body text-ds-ink outline-none transition-colors focus:border-ds-accent"
              />
            </div>
          </div>
        )}

        {showFilter && (
          <div role="group" aria-label="Filter by specialty" className="mt-8 flex flex-wrap gap-2">
            {chip("All", specialty === null, () => setSpecialty(null))}
            {specialties.map((s) => chip(s, specialty === s, () => setSpecialty(s)))}
          </div>
        )}

        {(showFilter || showSearch) && (
          <p role="status" aria-live="polite" className="sr-only">
            {visible.length === 0 ? "No doctors match." : `Showing ${visible.length} of ${list.length} doctors.`}
          </p>
        )}

        {visible.length === 0 ? (
          <div className="mt-10 rounded-ds-lg border border-dashed border-ds-line px-6 py-12 text-center md:mt-14">
            <p className="text-ds-body text-ds-ink-2">No doctors match your search.</p>
            <DsButton
              variant="secondary"
              className="mt-5"
              onClick={() => {
                setSpecialty(null);
                setQuery("");
              }}
            >
              Show all doctors
            </DsButton>
          </div>
        ) : (
          <ul
            aria-label="Doctors"
            className={dsCn("mt-10 grid gap-5 md:mt-14", team ? doctorGridClass(visible.length) : "md:grid-cols-2 lg:grid-cols-3")}
          >
            {visible.map((d, i) => (
              <DoctorCard
                key={d.id}
                doctor={d}
                index={i}
                clinicFee={profile?.consultation_fee}
                team={team}
                phone={phone}
                nextAvailable={renderNextAvailable ? renderNextAvailable(d) : d.bookable ? <NextAvailableChip slot={next[d.id]} now={now} /> : undefined}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export default DoctorsSection;
