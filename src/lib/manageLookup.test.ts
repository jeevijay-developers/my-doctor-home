import { describe, it, expect } from "vitest";
import { canLookup, hasPhone, notFoundMessage, parseLookupResponse, phoneDigits } from "./manageLookup";

describe("manageLookup", () => {
  it("phoneDigits keeps only digits", () => {
    expect(phoneDigits("+91 98765-43210")).toBe("919876543210");
  });

  it("a phone needs 10 digits, however it is formatted", () => {
    expect(hasPhone("98765 43210")).toBe(true);
    expect(hasPhone("+91-9876543210")).toBe(true);
    expect(hasPhone("98765")).toBe(false);
  });

  it("either a token or a phone is enough to search", () => {
    expect(canLookup("", "")).toBe(false);
    expect(canLookup("  ", "123")).toBe(false);
    expect(canLookup("TK7M2QX9", "")).toBe(true);
    expect(canLookup("", "9876543210")).toBe(true);
    expect(canLookup("TK7M2QX9", "9876543210")).toBe(true);
  });

  it("names what was searched in the not-found message", () => {
    expect(notFoundMessage("TK7M2QX9", "9876543210")).toMatch(/token and phone/);
    expect(notFoundMessage("TK7M2QX9", "")).toMatch(/token number/);
    expect(notFoundMessage("", "9876543210")).toMatch(/mobile number/);
  });

  it("parses the function's answers and treats anything odd as 'none'", () => {
    expect(parseLookupResponse({ mode: "full", appointment: { id: "a" } })).toEqual({ mode: "full", appointment: { id: "a" } });
    expect(parseLookupResponse({ mode: "list", appointments: [{ service_name: "X" }] }).mode).toBe("list");
    expect(parseLookupResponse({ mode: "list", appointments: [] })).toEqual({ mode: "none" });
    expect(parseLookupResponse({ mode: "full" })).toEqual({ mode: "none" });
    expect(parseLookupResponse({ mode: "needs_phone" })).toEqual({ mode: "needs_phone" });
    expect(parseLookupResponse(null)).toEqual({ mode: "none" });
    expect(parseLookupResponse("nonsense")).toEqual({ mode: "none" });
  });
});
