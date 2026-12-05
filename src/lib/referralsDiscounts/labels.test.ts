import { describe, expect, it } from "vitest";
import { discountSourceLabel } from "./labels";

describe("discountSourceLabel", () => {
  it("names each source", () => {
    expect(discountSourceLabel({ source: "sale", campaign_name: "Winter Sale", percent: undefined })).toBe("Winter Sale");
    expect(discountSourceLabel({ source: "coupon", campaign_name: "X", percent: undefined }, "SAVE10")).toBe("Coupon SAVE10");
    expect(discountSourceLabel({ source: "referral", campaign_name: undefined, percent: 20 })).toBe("Referral reward 20%");
    expect(discountSourceLabel({ source: "referral_welcome", campaign_name: undefined, percent: 15 })).toBe("Welcome discount 15%");
    expect(discountSourceLabel(null)).toBe("Discount");
  });
});
