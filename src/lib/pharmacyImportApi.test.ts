import { describe, expect, it } from "vitest";
import { importErrorMessage, rowErrorMessage } from "./pharmacyImportApi";

describe("importErrorMessage", () => {
  it("explains NOT_ELIGIBLE", () => {
    expect(importErrorMessage("NOT_ELIGIBLE")).toMatch(/Pro|Premium/);
  });
  it("explains DAILY_LIMIT with counts", () => {
    const hit = importErrorMessage("DAILY_LIMIT", { imports_today: 5, max_per_day: 5, rows_today: 100, max_rows_per_day: 2000 });
    expect(hit).toMatch(/today's limit of 5 imports/i);
    const rows = importErrorMessage("DAILY_LIMIT", { imports_today: 1, max_per_day: 5, rows_today: 1990, max_rows_per_day: 2000 });
    expect(rows).toMatch(/10 more items/);
  });
  it("falls back for DAILY_LIMIT without counts", () => {
    expect(importErrorMessage("DAILY_LIMIT")).toMatch(/today's import limit/i);
  });
  it("tells a too-large file from too many rows", () => {
    expect(importErrorMessage("PAYLOAD_INVALID", { max_rows: 1000, sent_rows: 50 })).toMatch(/too large/i);
    expect(importErrorMessage("PAYLOAD_INVALID", { max_rows: 1000, sent_rows: 5000 })).toMatch(/at most 1,000/);
  });
  it("covers permission and unknown codes", () => {
    expect(importErrorMessage("NOT_ALLOWED")).toMatch(/permission/);
    expect(importErrorMessage("WHATEVER")).toBe("Could not import. Please try again.");
  });
});

describe("rowErrorMessage", () => {
  it("maps known codes", () => {
    expect(rowErrorMessage("FORM")).toMatch(/form/i);
    expect(rowErrorMessage("EXPIRY_DATE")).toMatch(/expiry/i);
  });
  it("falls back for unknown codes", () => {
    expect(rowErrorMessage("SOMETHING_NEW")).toBe("Could not be saved.");
  });
});
