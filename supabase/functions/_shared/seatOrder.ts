// Doctor seats are RETIRED (owner decision 2026-12-03): Multiple doctors is included in Premium, so no
// seat is sold, priced or added to a renewal. The only thing left here is the check that a plan order
// does not carry a seats request. No Deno/npm imports: unit-tested under Vitest.

export const SEATS_RETIRED_CODE = "SEATS_RETIRED";
export const SEATS_RETIRED_MESSAGE = "Doctor seats are no longer sold. Multiple doctors is included in Premium.";

/**
 * True when a plan-order body asks for seats. Absent / null / 0 mean "no seats"; ANY other value
 * (a positive number, a string, a negative number...) counts as a request so it is refused loudly
 * instead of being ignored.
 */
export function seatsRequested(raw: unknown): boolean {
  return !(raw === undefined || raw === null || raw === 0);
}
