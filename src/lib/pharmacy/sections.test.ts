import { describe, expect, it } from "vitest";
import { PHARMACY_SECTIONS, visiblePharmacySections } from "./sections";

describe("visiblePharmacySections", () => {
  it("shows everything to someone with view + manage", () => {
    expect(visiblePharmacySections(() => true)).toHaveLength(PHARMACY_SECTIONS.length);
  });
  it("hides recall from view-only users", () => {
    const keys = visiblePharmacySections((p) => p === "pharmacy.view").map((s) => s.key);
    expect(keys).toContain("inventory");
    expect(keys).not.toContain("recall");
  });
  it("shows nothing without any permission", () => {
    expect(visiblePharmacySections(() => false)).toEqual([]);
  });
  it("has unique keys and paths under /admin/pharmacy", () => {
    expect(new Set(PHARMACY_SECTIONS.map((s) => s.key)).size).toBe(PHARMACY_SECTIONS.length);
    for (const s of PHARMACY_SECTIONS) expect(s.path.startsWith("/admin/pharmacy/")).toBe(true);
  });
});
