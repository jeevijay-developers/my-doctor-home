// Pure rule for which services one doctor of a team clinic offers (there are no per-doctor pages any more).


type ServiceLike = { id: string; type?: string | null };
type MappingLike = { service_id: string; practitioner_id: string };

/**
 * The services one doctor offers. A service with no mapping rows is offered by every doctor; with
 * rows, only by the doctors named. Mirrors the server rule (public_booking_price / SERVICE_NOT_OFFERED)
 * and ServicesSection. `onlineAllowed` hides online-only services the plan cannot sell.
 */
export function servicesForDoctor<T extends ServiceLike>(
  services: T[] | null | undefined,
  mappings: MappingLike[] | null | undefined,
  doctorId: string,
  onlineAllowed: boolean,
): T[] {
  const rows = mappings ?? [];
  return (services ?? [])
    .filter((s) => s.type !== "online" || onlineAllowed)
    .filter((s) => {
      const own = rows.filter((m) => m.service_id === s.id);
      return own.length === 0 || own.some((m) => m.practitioner_id === doctorId);
    });
}
