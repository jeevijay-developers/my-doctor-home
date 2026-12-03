import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN_PRICES, DEFAULT_ANNUAL_PLAN_PRICES, annualPerMonth, annualSavings, getEffectivePlanPrice } from "./planPrices";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("DEFAULT_PLAN_PRICES", () => {
  it("is ordered free < pro < premium", () => {
    expect(DEFAULT_PLAN_PRICES.free).toBe(0);
    expect(DEFAULT_PLAN_PRICES.pro).toBeGreaterThan(DEFAULT_PLAN_PRICES.free);
    expect(DEFAULT_PLAN_PRICES.premium).toBeGreaterThan(DEFAULT_PLAN_PRICES.pro);
  });
});

describe("getEffectivePlanPrice", () => {
  it("uses the tier default", () => {
    expect(getEffectivePlanPrice({ plan_tier: "pro" })).toBe(DEFAULT_PLAN_PRICES.pro);
    expect(getEffectivePlanPrice({ plan_tier: "premium" })).toBe(DEFAULT_PLAN_PRICES.premium);
  });
  it("treats null/undefined/empty tier as free", () => {
    expect(getEffectivePlanPrice({})).toBe(0);
    expect(getEffectivePlanPrice({ plan_tier: null })).toBe(0);
    expect(getEffectivePlanPrice({ plan_tier: "" })).toBe(0);
  });
  it("unknown tier is 0", () => {
    expect(getEffectivePlanPrice({ plan_tier: "enterprise" })).toBe(0);
  });
  it("custom price overrides, including a legitimate 0", () => {
    expect(getEffectivePlanPrice({ plan_tier: "pro", custom_plan_price: 999 })).toBe(999);
    expect(getEffectivePlanPrice({ plan_tier: "pro", custom_plan_price: 0 })).toBe(0);
  });
  it("null custom price falls through; numeric strings are coerced", () => {
    expect(getEffectivePlanPrice({ plan_tier: "pro", custom_plan_price: null })).toBe(DEFAULT_PLAN_PRICES.pro);
    expect(getEffectivePlanPrice({ plan_tier: "pro", custom_plan_price: "1200" as unknown as number })).toBe(1200);
  });
  it("honours a supplied price table", () => {
    expect(getEffectivePlanPrice({ plan_tier: "pro" }, { pro: 1 })).toBe(1);
    expect(getEffectivePlanPrice({ plan_tier: "premium" }, { pro: 1 })).toBe(0);
  });
});

describe("annual plan prices", () => {
  it("defaults to 18,000 / 25,000 a year", () => {
    expect(DEFAULT_ANNUAL_PLAN_PRICES).toEqual({ free: 0, pro: 18000, premium: 25000 });
  });

  it("the fallback matches what the annual_billing migration seeds", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261205090000_annual_billing.sql"), "utf8");
    expect(sql).toMatch(/'pro_annual_price',\s*to_jsonb\(18000\)/);
    expect(sql).toMatch(/'premium_annual_price',\s*to_jsonb\(25000\)/);
  });

  it("annualSavings compares the annual price with twelve monthly payments", () => {
    expect(annualSavings(1899, 18000)).toEqual({ amount: 4788, percent: 21 });
    expect(annualSavings(2499, 25000)).toEqual({ amount: 4988, percent: 16 });
  });

  it("annualSavings is zero (never negative) when annual is not cheaper or a price is missing", () => {
    expect(annualSavings(1000, 12000)).toEqual({ amount: 0, percent: 0 });
    expect(annualSavings(1000, 15000)).toEqual({ amount: 0, percent: 0 });
    expect(annualSavings(0, 100)).toEqual({ amount: 0, percent: 0 });
    expect(annualSavings(1000, 0)).toEqual({ amount: 0, percent: 0 });
  });

  it("annualPerMonth is one twelfth", () => {
    expect(annualPerMonth(18000)).toBe(1500);
  });
});
