import { describe, it, expect } from "vitest";
import { FEATURE_KEYS } from "./features";

describe("FEATURE_KEYS", () => {
  it("includes pharmacy", () => {
    expect(FEATURE_KEYS.PHARMACY).toBe("pharmacy");
  });
});
