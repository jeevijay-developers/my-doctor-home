import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURE_KEYS } from "./features";
import { FEATURE_BULLETS } from "./customPlan";
import { TIER_LABELS, TIER_PRICES, TIER_FEATURE_KEYS, hasNoActivePlan, getTierFeatures, getPlanComparison, getSubscriptionCardStates, getDoctorTierPrice, DEFAULT_APPOINTMENT_CAP } from "./planFeatures";

describe("planFeatures", () => {
  it("labels free and pro identically as Pro, premium as Premium", () => {
    expect(TIER_LABELS.free).toBe("Pro");
    expect(TIER_LABELS.pro).toBe("Pro");
    expect(TIER_LABELS.premium).toBe("Premium");
  });

  it("exposes real prices", () => {
    expect(TIER_PRICES.pro).toBe(1499);
    expect(TIER_PRICES.premium).toBe(3999);
  });

  it("getDoctorTierPrice respects custom price overrides for the matching tier and falls back otherwise", () => {
    // Premium doctor with ₹9000 custom price override
    const premiumDoc = { plan_tier: "premium", custom_plan_price: 9000 };
    expect(getDoctorTierPrice("premium", premiumDoc)).toBe(9000);
    expect(getDoctorTierPrice("pro", premiumDoc)).toBe(1499);

    // Doctor with no custom price override
    const normalDoc = { plan_tier: "pro", custom_plan_price: null };
    expect(getDoctorTierPrice("pro", normalDoc)).toBe(1499);
    expect(getDoctorTierPrice("premium", normalDoc)).toBe(3999);

    // With custom dynamic default prices passed in
    const dynamicDefaults = { free: 0, pro: 1799, premium: 4499 };
    expect(getDoctorTierPrice("pro", normalDoc, dynamicDefaults)).toBe(1799);
    expect(getDoctorTierPrice("premium", normalDoc, dynamicDefaults)).toBe(4499);
    // Custom doctor override still takes precedence over dynamic defaults
    expect(getDoctorTierPrice("premium", premiumDoc, dynamicDefaults)).toBe(9000);
    expect(getDoctorTierPrice("pro", premiumDoc, dynamicDefaults)).toBe(1799);
  });

  it("hasNoActivePlan is true only for expired and cancelled", () => {
    expect(hasNoActivePlan("expired")).toBe(true);
    expect(hasNoActivePlan("cancelled")).toBe(true);
    expect(hasNoActivePlan("trial")).toBe(false);
    expect(hasNoActivePlan("active")).toBe(false);
  });

  it("getTierFeatures includes the live cap for pro, omits it for premium", () => {
    const basic = getTierFeatures("pro", 100);
    expect(basic.some((f) => f.includes("100"))).toBe(true);
    expect(basic).toContain("AI blog writer");
    expect(basic).toContain("Billing & invoices");
    expect(basic.indexOf("AI blog writer")).toBeGreaterThan(basic.indexOf("Up to 100 appointments/month"));
    expect(basic).toContain("Patient list with CSV import");
    expect(basic).not.toContain("Basic analytics");
    expect(basic.indexOf("Billing & invoices")).toBeGreaterThan(basic.indexOf("AI blog writer"));
    expect(basic).not.toContain("Video consultations (patients see you online)");

    const premium = getTierFeatures("premium", 100);
    expect(premium).toContain("All features included in Pro plan");
    expect(premium).toContain("Video consultations (patients see you online)");
    expect(premium).toContain("Patient medical records & checkup reminders");
    expect(premium).toContain("Staff roles & access");
    // Already covered by "All features included in Pro plan" — not repeated
    expect(premium).not.toContain("Billing & invoices");
    expect(premium).not.toContain("AI blog writer");
  });

  it("trial: premium is current via trial, both show subscription CTAs", () => {
    const { basic, premium } = getSubscriptionCardStates("trial", "free", true);
    expect(premium.isCurrent).toBe(true);
    expect(premium.showCta).toBe(true);
    expect(basic.showCta).toBe(true);
  });

  it("active premium tier: premium current with renewal CTA, basic shows schedule CTA", () => {
    const { basic, premium } = getSubscriptionCardStates("active", "premium", true);
    expect(premium.isCurrent).toBe(true);
    expect(premium.showCta).toBe(true);
    expect(basic.isCurrent).toBe(false);
    expect(basic.showCta).toBe(true);
  });

  it("active basic tier: basic current with renewal CTA, premium shows upgrade CTA", () => {
    const { basic, premium } = getSubscriptionCardStates("active", "pro", false);
    expect(basic.isCurrent).toBe(true);
    expect(basic.showCta).toBe(true);
    expect(premium.showCta).toBe(true);
  });

  it("expired: neither card is current, both show a CTA", () => {
    const { basic, premium } = getSubscriptionCardStates("expired", "free", false);
    expect(basic.isCurrent).toBe(false);
    expect(basic.showCta).toBe(true);
    expect(premium.isCurrent).toBe(false);
    expect(premium.showCta).toBe(true);
  });

  it("cancelled (suspended): nothing can be bought until support lifts it", () => {
    const { basic, premium } = getSubscriptionCardStates("cancelled", "free", false);
    expect(basic.showCta).toBe(false);
    expect(premium.showCta).toBe(false);
    expect(basic.badge).toMatch(/suspended/i);
  });
});

describe("plan lists match what the database gates", () => {
  const sql = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
  // The tier each feature starts at: the seed rows, then the later UPDATE that moved two keys to Pro.
  const seeded = sql("20260820150000_feature_entitlement_overrides.sql");
  const tierOf: Record<string, string> = {};
  for (const m of seeded.matchAll(/\('([a-z_]+)',\s*'[^']*',\s*'(?:[^']|'')*',\s*'(pro|premium)',\s*\d+\)/g)) tierOf[m[1]] = m[2];
  const moved = sql("20260820151000_pro_plan_ai_blog_billing.sql").match(/key IN \(([^)]*)\)/)?.[1] ?? "";
  for (const k of moved.match(/'([a-z_]+)'/g) ?? []) tierOf[k.replace(/'/g, "")] = "pro";
  // Pharmacy was added later, as a Pro+ feature.
  const pharmacySeed = sql("20261203085000_pharmacy_feature_flag.sql").match(/\('pharmacy',\s*'[^']*',\s*'(?:[^']|'')*',\s*'(pro|premium)',/)?.[1];
  if (pharmacySeed) tierOf.pharmacy = pharmacySeed;
  // Smart prescribing was added later, as a Pro+ feature.
  const erxSeed = sql("20261224133900_erx_feature_flag.sql").match(/\('erx_smart',\s*'[^']*',\s*'(?:[^']|'')*',\s*'(pro|premium)',/)?.[1];
  if (erxSeed) tierOf.erx_smart = erxSeed;

  it("lists exactly the features the table puts at each tier", () => {
    const gatedKeys = [FEATURE_KEYS.AI_BLOG_WRITER, FEATURE_KEYS.BILLING_INVOICES, FEATURE_KEYS.ONLINE_CONSULTATION, FEATURE_KEYS.PATIENT_RECORDS, FEATURE_KEYS.STAFF_MANAGEMENT, FEATURE_KEYS.PHARMACY, FEATURE_KEYS.ERX_SMART];
    for (const k of gatedKeys) expect(tierOf[k], k).toBeDefined();
    expect([...TIER_FEATURE_KEYS.pro].sort()).toEqual(gatedKeys.filter((k) => tierOf[k] === "pro").sort());
    expect([...TIER_FEATURE_KEYS.premium].sort()).toEqual(gatedKeys.filter((k) => tierOf[k] === "premium").sort());
  });

  it("shows every gated feature on the right card and never twice", () => {
    const pro = getTierFeatures("pro", 100);
    const premium = getTierFeatures("premium", 100);
    for (const k of TIER_FEATURE_KEYS.pro) { expect(pro).toContain(FEATURE_BULLETS[k]); expect(premium).not.toContain(FEATURE_BULLETS[k]); }
    for (const k of TIER_FEATURE_KEYS.premium) { expect(premium).toContain(FEATURE_BULLETS[k]); expect(pro).not.toContain(FEATURE_BULLETS[k]); }
  });

  it("the /pricing table agrees with the cards", () => {
    const rows = getPlanComparison(100).flatMap((g) => g.rows);
    for (const k of TIER_FEATURE_KEYS.pro) expect(rows.find((r) => r.label === FEATURE_BULLETS[k])).toMatchObject({ pro: true, premium: true });
    for (const k of TIER_FEATURE_KEYS.premium) expect(rows.find((r) => r.label === FEATURE_BULLETS[k])).toMatchObject({ pro: false, premium: true });
    expect(rows.find((r) => r.label === "Monthly appointments")).toMatchObject({ pro: "Up to 100", premium: "Unlimited" });
  });

  it("the code fallback for the Pro appointment limit matches the latest basic_appointment_cap migration", () => {
    const latest = sql("20261204135000_basic_appointment_cap_300.sql");
    const value = Number(latest.match(/'basic_appointment_cap',\s*'(\d+)'/)?.[1]);
    expect(value).toBe(DEFAULT_APPOINTMENT_CAP);
  });

  it("patient import is open to the trial, Pro and Premium (patient_import_eligible)", () => {
    const latest = sql("20261130110000_patient_import_during_trial.sql");
    expect(latest).toMatch(/plan_status::text = 'trial'/);
    expect(latest).toMatch(/IN \('pro', 'premium'\)/);
  });
});

describe("multiple doctors is included in Premium at no extra cost", () => {
  it("is on the Premium card, never on Pro, and names the maximum only when it is given", () => {
    expect(getTierFeatures("premium", 100)).toContain("Multiple doctors in one clinic, no extra cost");
    expect(getTierFeatures("premium", 100, 15)).toContain("Add up to 15 doctors at no extra cost");
    expect(getTierFeatures("premium", 100, 15)).not.toContain("Multiple doctors in one clinic, no extra cost");
    expect(getTierFeatures("pro", 100).join("|")).not.toMatch(/doctors/i);
  });

  it("the /pricing table has a Multiple doctors row: Pro 1 doctor, Premium included, custom per plan", () => {
    const row = getPlanComparison(100).flatMap((g) => g.rows).find((r) => r.label === "Multiple doctors");
    expect(row).toEqual({ label: "Multiple doctors", pro: "1 doctor", premium: "Included, no extra cost", custom: "Per plan" });
    const capped = getPlanComparison(100, 15).flatMap((g) => g.rows).find((r) => r.label === "Multiple doctors");
    expect(capped?.premium).toBe("Up to 15, no extra cost");
  });
});
