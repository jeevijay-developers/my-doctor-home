import { describe, expect, it } from "vitest";
import { gs1DateToIso, isLikelyBarcode, normalizeScan, parseGs1 } from "./barcode";

const GS = "\x1d";

describe("normalizeScan", () => {
  it("trims, strips CR/LF/ETX and symbology ids, keeps GS", () => {
    expect(normalizeScan("  8901234567890\r\n")).toBe("8901234567890");
    expect(normalizeScan("\x028901234567890\x03")).toBe("8901234567890");
    expect(normalizeScan("]d2010123")).toBe("010123");
    expect(normalizeScan("A\x1dB")).toBe("A\x1dB");
    expect(normalizeScan("\x1dAB\x1d")).toBe("AB");
  });
  it("handles non-strings", () => {
    expect(normalizeScan(undefined as unknown as string)).toBe("");
  });
});

describe("isLikelyBarcode", () => {
  it("accepts digits and alnum, rejects short, spaced or empty", () => {
    expect(isLikelyBarcode("8901234567890\n")).toBe(true);
    expect(isLikelyBarcode("ABC123")).toBe(true);
    expect(isLikelyBarcode("abc")).toBe(false);
    expect(isLikelyBarcode("hello world")).toBe(false);
    expect(isLikelyBarcode("")).toBe(false);
  });
});

describe("gs1DateToIso", () => {
  it("handles day 00 as last day of month and rejects bad dates", () => {
    expect(gs1DateToIso("251200")).toBe("2025-12-31");
    expect(gs1DateToIso("240200")).toBe("2024-02-29");
    expect(gs1DateToIso("250200")).toBe("2025-02-28");
    expect(gs1DateToIso("251231")).toBe("2025-12-31");
    expect(gs1DateToIso("251332")).toBeUndefined();
    expect(gs1DateToIso("250231")).toBeUndefined();
    expect(gs1DateToIso("25AB00")).toBeUndefined();
  });
});

describe("parseGs1", () => {
  it("parses the parenthesised form", () => {
    expect(parseGs1("(01)08901234567890(17)261231(10)AB12C")).toEqual({ gtin: "08901234567890", expiry: "2026-12-31", batch: "AB12C" });
    expect(parseGs1("(01)08901234567890(10)LOT 1(17)261200(30)12")).toEqual({
      gtin: "08901234567890", batch: "LOT 1", expiry: "2026-12-31", qty: 12,
    });
  });
  it("parses raw FNC1 form with a variable batch in the middle", () => {
    expect(parseGs1(`01089012345678901726123110BATCH9${GS}3012`)).toEqual({
      gtin: "08901234567890", expiry: "2026-12-31", batch: "BATCH9", qty: 12,
    });
  });
  it("variable field at the end needs no separator; fixed fields follow without one", () => {
    expect(parseGs1("0108901234567890" + "10LOT7")).toEqual({ gtin: "08901234567890", batch: "LOT7" });
    expect(parseGs1("0108901234567890" + "17261231")).toEqual({ gtin: "08901234567890", expiry: "2026-12-31" });
  });
  it("supports AI 21 and 37", () => {
    expect(parseGs1(`010890123456789021SER1${GS}3705`)).toEqual({ gtin: "08901234567890", qty: 5 });
  });
  it("returns null for plain barcodes and for 01-prefixed codes with a bad check digit", () => {
    expect(parseGs1("8901234567890")).toBeNull();
    expect(parseGs1("0123456789012345678")).toBeNull();
    expect(parseGs1("")).toBeNull();
  });
  it("is tolerant of malformed input", () => {
    expect(parseGs1("(01)")).toBeNull();
    expect(parseGs1("(17)999999")).toBeNull();
    expect(parseGs1("(01)123(10)B")).toEqual({ batch: "B" });
    // truncated expiry after valid gtin: keeps the gtin
    expect(parseGs1("010890123456789017261")).toEqual({ gtin: "08901234567890" });
    // unknown AI stops safely
    expect(parseGs1("010890123456789099ABC")).toEqual({ gtin: "08901234567890" });
    // bad month ignored
    expect(parseGs1("(01)08901234567890(17)261300")).toEqual({ gtin: "08901234567890" });
  });
  it("accepts a symbology prefix and trailing CR", () => {
    expect(parseGs1("]d2(01)08901234567890(10)Z\r")).toEqual({ gtin: "08901234567890", batch: "Z" });
  });
});
