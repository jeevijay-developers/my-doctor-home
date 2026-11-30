// One rule for "is online (video) consultation offered?" on the public doctor site.
// Pure and import-free on purpose: the crawler code in src/lib/seo imports it too.

type ServiceTypeLike = { type?: string | null };

export type OnlineConsultationInput = {
  /** website_settings.show_online_consultation: the doctor's own switch in the dashboard. */
  showOnlineConsultation: boolean | null | undefined;
  /** The plan/feature flag `online_consultation`. Omit where it cannot be known (crawler HTML). */
  featureEnabled?: boolean | null;
  /** practitioners.online_booking of the doctor being shown or booked, when one is. */
  doctorOnlineBooking?: boolean | null;
};

export function isOnlineConsultationOffered(input: OnlineConsultationInput): boolean {
  if (input.showOnlineConsultation !== true) return false;
  if (input.featureEnabled === false || input.featureEnabled === null) return false;
  if (input.doctorOnlineBooking === false) return false;
  return true;
}

/** Drops online-only services when online consultation is not offered; clinic and 'both' services stay. */
export function servicesWithoutOnlineWhenOff<T extends ServiceTypeLike>(services: T[] | null | undefined, offered: boolean): T[] {
  return (services ?? []).filter((s) => offered || s.type !== "online");
}
