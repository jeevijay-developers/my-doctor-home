import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aiDailyLimits, enforceAiDailyBudget } from "./aiBudget";

let env: Record<string, string> = {};
beforeEach(() => {
  env = {};
  (globalThis as any).Deno = { env: { get: (k: string) => env[k] } };
});
afterEach(() => {
  delete (globalThis as any).Deno;
});

// Fake admin whose consume_rate_limit allows `allowed[key]` calls per key, like the real counter.
const fakeAdmin = (caps: Record<string, number>) => {
  const used: Record<string, number> = {};
  const calls: Array<{ key: string; limit: number; window: number }> = [];
  return {
    calls,
    rpc: async (_fn: string, a: { _key: string; _limit: number; _window_seconds: number }) => {
      calls.push({ key: a._key, limit: a._limit, window: a._window_seconds });
      used[a._key] = (used[a._key] ?? 0) + 1;
      const cap = caps[a._key] ?? a._limit;
      return { data: a._limit >= 1 && used[a._key] <= Math.min(cap, a._limit), error: null };
    },
  };
};

describe("aiDailyLimits", () => {
  it("uses the defaults and lets a secret change them", () => {
    expect(aiDailyLimits("blog")).toEqual({ doctor: 40, global: 1500 });
    env.AI_LIMIT_BANNER_GLOBAL_DAILY = "50";
    expect(aiDailyLimits("banner")).toEqual({ doctor: 25, global: 50 });
  });
  it("has a budget for the prescribing helper", () => {
    expect(aiDailyLimits("erx")).toEqual({ doctor: 60, global: 1500 });
    env.AI_LIMIT_ERX_GLOBAL_DAILY = "0";
    expect(aiDailyLimits("erx")).toEqual({ doctor: 60, global: 0 });
  });
  it("ignores junk values and keeps 0 (off switch)", () => {
    env.AI_LIMIT_BLOG_DOCTOR_DAILY = "abc";
    env.AI_LIMIT_BLOG_GLOBAL_DAILY = "0";
    expect(aiDailyLimits("blog")).toEqual({ doctor: 40, global: 0 });
  });
});

describe("enforceAiDailyBudget", () => {
  it("allows a call under both limits and uses one-day windows", async () => {
    const admin = fakeAdmin({});
    expect(await enforceAiDailyBudget(admin, "doc-1", "blog")).toBeNull();
    expect(admin.calls.map((c) => c.key)).toEqual(["ai-blog:day:doctor:doc-1", "ai-blog:day:global"]);
    expect(admin.calls.every((c) => c.window === 86400)).toBe(true);
  });

  it("stops a doctor at their daily limit with a clear message, without touching the global counter", async () => {
    env.AI_LIMIT_BLOG_DOCTOR_DAILY = "2";
    const admin = fakeAdmin({});
    await enforceAiDailyBudget(admin, "doc-1", "blog");
    await enforceAiDailyBudget(admin, "doc-1", "blog");
    const res = await enforceAiDailyBudget(admin, "doc-1", "blog");
    expect(res?.status).toBe(429);
    expect((await res!.json()).code).toBe("AI_DAILY_LIMIT");
    expect(admin.calls.filter((c) => c.key === "ai-blog:day:global")).toHaveLength(2);
  });

  it("stops everyone once the platform-wide ceiling is hit, even for a fresh account", async () => {
    env.AI_LIMIT_BANNER_GLOBAL_DAILY = "2";
    const admin = fakeAdmin({});
    expect(await enforceAiDailyBudget(admin, "a", "banner")).toBeNull();
    expect(await enforceAiDailyBudget(admin, "b", "banner")).toBeNull();
    const res = await enforceAiDailyBudget(admin, "c", "banner");
    expect(res?.status).toBe(429);
    expect((await res!.json()).code).toBe("AI_PLATFORM_LIMIT");
  });

  it("a limit of 0 switches the feature off", async () => {
    env.AI_LIMIT_BIO_GLOBAL_DAILY = "0";
    const res = await enforceAiDailyBudget(fakeAdmin({}), "doc-1", "bio");
    expect(res?.status).toBe(429);
  });

  it("limits the prescribing helper with its own counters and a message that fits it", async () => {
    env.AI_LIMIT_ERX_GLOBAL_DAILY = "1";
    const admin = fakeAdmin({});
    expect(await enforceAiDailyBudget(admin, "clinic-1", "erx")).toBeNull();
    expect(admin.calls.map((c) => c.key)).toEqual(["ai-erx:day:doctor:clinic-1", "ai-erx:day:global"]);
    const body = await (await enforceAiDailyBudget(admin, "clinic-2", "erx"))!.json();
    expect(body.code).toBe("AI_PLATFORM_LIMIT");
    expect(body.error).not.toContain("article");
  });

  it("keeps features separate", async () => {
    env.AI_LIMIT_BANNER_GLOBAL_DAILY = "0";
    expect(await enforceAiDailyBudget(fakeAdmin({}), "doc-1", "blog")).toBeNull();
  });
});
