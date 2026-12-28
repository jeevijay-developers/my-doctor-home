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

describe("suggestCatalogMatch with a drug id", () => {
  const D500 = "11111111-1111-4111-8111-111111111111";
  const D650 = "22222222-2222-4222-8222-222222222222";
  const dolo = [
    { id: "d500", name: "Dolo 500", brand_name: null, generic_name: "Paracetamol", master_drug_id: D500 },
    { id: "d650", name: "Dolo 650", brand_name: null, generic_name: "Paracetamol", master_drug_id: D650 },
    { id: "plain", name: "Dolo", brand_name: null, generic_name: null },
  ];
  it("an item linked to the drug beats any text match", () => {
    expect(suggestCatalogMatch("Dolo", dolo, { drugId: D650 })?.id).toBe("d650");
    expect(suggestCatalogMatch("Dolo", dolo, { drugId: D500 })?.id).toBe("d500");
    expect(suggestCatalogMatch("something else", dolo, { drugId: D650 })?.id).toBe("d650");
  });
  it("falls back to text when no item is linked to the drug", () => {
    expect(suggestCatalogMatch("Dolo", dolo, { drugId: "33333333-3333-4333-8333-333333333333" })?.id).toBe("plain");
  });
  it("calls without opts or drug id give the old results", () => {
    expect(suggestCatalogMatch("Dolo", dolo)?.id).toBe(suggestCatalogMatch("Dolo", dolo, {})?.id);
    expect(suggestCatalogMatch("Dolo", dolo, { drugId: null })?.id).toBe(suggestCatalogMatch("Dolo", dolo)?.id);
    expect(suggestCatalogMatch("Tab Paracetamol 500mg", items, { drugId: D500 })?.id).toBe("a");
  });
  it("with several items linked to one drug, the prescribed name picks the brand", () => {
    const two = [
      { id: "a", name: "Crocin 650", brand_name: null, generic_name: null, master_drug_id: D650 },
      { id: "b", name: "Dolo 650", brand_name: null, generic_name: null, master_drug_id: D650 },
    ];
    expect(suggestCatalogMatch("Dolo 650", two, { drugId: D650 })?.id).toBe("b");
    expect(suggestCatalogMatch("Crocin 650", two, { drugId: D650 })?.id).toBe("a");
    expect(suggestCatalogMatch("Unrelated", two, { drugId: D650 })?.id).toBe("a");
  });
});
