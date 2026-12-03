import { describe, expect, it } from "vitest";
import { SEATS_RETIRED_CODE, SEATS_RETIRED_MESSAGE, seatsRequested } from "./seatOrder.ts";

describe("seatsRequested", () => {
  it("treats absent / null / 0 as no seats", () => {
    expect(seatsRequested(undefined)).toBe(false);
    expect(seatsRequested(null)).toBe(false);
    expect(seatsRequested(0)).toBe(false);
  });
  it("treats every other value as a seats request, so it is refused and never silently ignored", () => {
    for (const v of [1, 3, 14, 1000, -1, 1.5, "2", "0", NaN, true, false, {}, []]) {
      expect(seatsRequested(v)).toBe(true);
    }
  });
});

describe("retired seat answer", () => {
  it("uses the code the screens map", () => {
    expect(SEATS_RETIRED_CODE).toBe("SEATS_RETIRED");
    expect(SEATS_RETIRED_MESSAGE).toMatch(/included in Premium/);
  });
});
