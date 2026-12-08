import { describe, expect, it } from "vitest";
import { invoiceDateIssue, lineIssues, marginPct, shelfIssue } from "./receiveRules";

const base = { batch: "B1", expiry: "2027-12-01", mfg: "", qty: "10", cost: "5", mrp: "8" };
const T = "2026-12-03";

describe("receiveRules", () => {
  it("passes a clean line", () => {
    expect(lineIssues(base, T, 10)).toEqual({ errors: [], pending: [], warnings: [], info: [] });
  });
  it("blocks past expiry, MRP below cost, mfg after expiry", () => {
    expect(lineIssues({ ...base, expiry: "2026-12-03" }, T, null).errors.join()).toMatch(/already passed/);
    expect(lineIssues({ ...base, mrp: "4" }, T, null).errors.join()).toMatch(/below the cost/);
    expect(lineIssues({ ...base, mfg: "2028-01-01" }, T, null).errors.join()).toMatch(/after the expiry/);
  });
  it("warns short-dated and very short-dated", () => {
    expect(lineIssues({ ...base, expiry: "2027-02-20" }, T, null).warnings.join()).toMatch(/^Short-dated/);
    expect(lineIssues({ ...base, expiry: "2027-01-15" }, T, null).warnings.join()).toMatch(/Very short-dated/);
  });
  it("gives info for over-receipt", () => {
    expect(lineIssues({ ...base, qty: "12" }, T, 10).info[0]).toMatch(/Over-receipt is allowed/);
  });
  it("margin and invoice date", () => {
    expect(marginPct(5, 8)).toBe(37.5);
    expect(marginPct(5, 0)).toBeNull();
    expect(invoiceDateIssue("2026-12-04", T)).toMatch(/future/);
    expect(invoiceDateIssue("", T)).toBeNull();
  });
});

describe("shelfIssue", () => {
  it("accepts blank and up to 40 characters", () => {
    expect(shelfIssue("")).toBeNull();
    expect(shelfIssue(null)).toBeNull();
    expect(shelfIssue("A-3")).toBeNull();
    expect(shelfIssue("x".repeat(40))).toBeNull();
  });
  it("refuses over 40 characters", () => {
    expect(shelfIssue("x".repeat(41))).toMatch(/at most 40/);
  });
});

describe("empty required fields are 'pending', wrong values are not", () => {
  const T2 = "2026-12-04";
  it("marks blanks as pending and keeps wrong values as plain errors", () => {
    const blank = { batch: "", expiry: "", mfg: "", qty: "", cost: "", mrp: "" };
    const r = lineIssues(blank, T2, null);
    expect(r.errors.length).toBe(r.pending.length);
    expect(r.pending.join()).toMatch(/batch number/);
    const wrong = lineIssues({ batch: "B1", expiry: "2020-01-01", mfg: "", qty: "5", cost: "4", mrp: "2" }, T2, null);
    expect(wrong.pending).toEqual([]);
    expect(wrong.errors.join()).toMatch(/already passed/);
    expect(wrong.errors.join()).toMatch(/below the cost/);
  });
});
