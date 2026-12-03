import { describe, it, expect, beforeEach } from "vitest";
import {
  normalizeMedicineName, suggestCatalogMatch, defaultQuantity, buildSaleLines,
  loadRememberedMatches, rememberMatches,
} from "./dispenseMatch";

const items = [
  { id: "a", name: "Paracetamol 500mg Tablet", brand_name: "Crocin", generic_name: "Paracetamol" },
  { id: "b", name: "Amoxicillin 250 Capsule", brand_name: "Mox", generic_name: "Amoxicillin" },
  { id: "c", name: "Cetirizine Syrup", brand_name: null, generic_name: "Cetirizine" },
];
const med = (o: Partial<{ morning: 0 | 1; afternoon: 0 | 1; evening: 0 | 1; durationDays: number }> = {}) => ({
  name: "x", strength: "", morning: 0 as const, afternoon: 0 as const, evening: 0 as const, durationDays: 0, food: "after" as const, ...o,
});

describe("normalizeMedicineName", () => {
  it("lowercases and strips forms and strengths", () => {
    expect(normalizeMedicineName("Tab. Paracetamol 500 mg")).toBe("paracetamol");
    expect(normalizeMedicineName("  CROCIN 650mg Tablets ")).toBe("crocin");
    expect(normalizeMedicineName("Cetirizine Syrup 5ml")).toBe("cetirizine");
  });
});

describe("suggestCatalogMatch", () => {
  it("matches exact normalized names, brand, and generic", () => {
    expect(suggestCatalogMatch("Tab Paracetamol 500mg", items)?.id).toBe("a");
    expect(suggestCatalogMatch("crocin", items)?.id).toBe("a");
    expect(suggestCatalogMatch("Cap Amoxicillin", items)?.id).toBe("b");
  });
  it("matches by prefix and token overlap", () => {
    expect(suggestCatalogMatch("Cetiriz", items)?.id).toBe("c");
    expect(suggestCatalogMatch("Syp Cetirizine HCl", items)?.id).toBe("c");
  });
  it("returns null when nothing is close or text is blank", () => {
    expect(suggestCatalogMatch("Ibuprofen", items)).toBeNull();
    expect(suggestCatalogMatch("  ", items)).toBeNull();
  });
  it("is deterministic on ties", () => {
    const tie = [{ id: "z", name: "Foo", brand_name: null, generic_name: null }, { id: "y", name: "Foo", brand_name: null, generic_name: null }];
    expect(suggestCatalogMatch("foo", tie)?.id).toBe("y");
  });
});

describe("defaultQuantity", () => {
  it("multiplies doses per day by days", () => {
    expect(defaultQuantity(med({ morning: 1, evening: 1, durationDays: 5 }))).toBe(10);
  });
  it("falls back to 1", () => {
    expect(defaultQuantity(med())).toBe(1);
    expect(defaultQuantity(med({ morning: 1 }))).toBe(1);
    expect(defaultQuantity(med({ durationDays: 3 }))).toBe(1);
  });
});

describe("buildSaleLines", () => {
  it("skips unmapped, skipped and zero rows", () => {
    expect(buildSaleLines([
      { itemId: "a", qty: 2, skip: false },
      { itemId: null, qty: 2, skip: false },
      { itemId: "b", qty: 0, skip: false },
      { itemId: "c", qty: 3, skip: true },
    ])).toEqual([{ itemId: "a", qty: 2 }]);
  });
});

describe("remembered matches", () => {
  beforeEach(() => localStorage.clear());
  it("round-trips per clinic and normalized name", () => {
    rememberMatches("clinic1", [{ medicineName: "Tab Crocin 650", itemId: "a" }]);
    expect(loadRememberedMatches("clinic1")[normalizeMedicineName("crocin")]).toBe("a");
    expect(loadRememberedMatches("clinic2")).toEqual({});
  });
  it("survives corrupt or failing storage", () => {
    localStorage.setItem("pharmacy.dispenseMatch.c", "{bad");
    expect(loadRememberedMatches("c")).toEqual({});
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error("full"); };
    expect(() => rememberMatches("c", [{ medicineName: "x", itemId: "a" }])).not.toThrow();
    Storage.prototype.setItem = orig;
  });
});
