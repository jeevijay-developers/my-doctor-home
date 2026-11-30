import { describe, it, expect } from "vitest";
import { lookupPincode, isValidPincode } from "./pincode";
import { INDIA_STATES, getCitiesForState } from "./indiaStatesCities";

describe("lookupPincode", () => {
  it("resolves a metro pincode to state and city", () => {
    expect(lookupPincode("560001")).toEqual({ state: "Karnataka", city: "Bengaluru" });
    expect(lookupPincode("110001")).toEqual({ state: "Delhi", city: "New Delhi" });
    expect(lookupPincode("400050")).toEqual({ state: "Maharashtra", city: "Mumbai" });
  });

  it("resolves only the state when the city is unknown", () => {
    expect(lookupPincode("335001")).toEqual({ state: "Rajasthan", city: null });
  });

  it("applies three-digit exceptions", () => {
    expect(lookupPincode("160017")?.state).toBe("Chandigarh");
    expect(lookupPincode("403001")?.state).toBe("Goa");
    expect(lookupPincode("834001")).toEqual({ state: "Jharkhand", city: "Ranchi" });
    expect(lookupPincode("248001")).toEqual({ state: "Uttarakhand", city: "Dehradun" });
  });

  it("rejects malformed pincodes", () => {
    expect(lookupPincode("012345")).toBeNull();
    expect(lookupPincode("56000")).toBeNull();
    expect(lookupPincode("5600011")).toBeNull();
    expect(isValidPincode("560001")).toBe(true);
  });

  it("only ever returns states and cities that exist in the pickers", () => {
    for (let a = 11; a <= 85; a++) {
      const loc = lookupPincode(`${a}0001`);
      if (!loc) continue;
      expect(INDIA_STATES).toContain(loc.state);
      if (loc.city) expect(getCitiesForState(loc.state)).toContain(loc.city);
    }
  });
});
