// Daily spending guard for the Gemini-backed functions (ai-blog-writer, ai-blog-banner, ai-bio-writer, erx-ai-assist).
//
// Each function already has a per-doctor HOURLY limit. This adds two more checks, both fixed UTC-day windows
// stored by consume_rate_limit:
//   1. a per-doctor daily limit, so one account cannot run the hourly limit around the clock;
//   2. a GLOBAL daily ceiling per feature, so the bill has a hard upper bound however many accounts
//      (trials, sign-ups) are used. Worst case per feature per day = global limit x cost of one call.
//
// Limits are plain numbers with defaults below and can be changed WITHOUT a deploy of code, only a secret:
//   AI_LIMIT_<KIND>_DOCTOR_DAILY, AI_LIMIT_<KIND>_GLOBAL_DAILY   (KIND = BLOG | BANNER | BIO | ERX)
// e.g. `supabase secrets set AI_LIMIT_BANNER_GLOBAL_DAILY=0` switches that feature off for everyone
// (consume_rate_limit refuses any limit below 1).
import { enforceRateLimit } from "./rateLimit.ts";

export type AiKind = "blog" | "banner" | "bio" | "erx";

export const AI_DAILY_DEFAULTS: Record<AiKind, { doctor: number; global: number }> = {
  blog: { doctor: 40, global: 1500 },
  banner: { doctor: 25, global: 600 }, // images cost the most per call
  bio: { doctor: 30, global: 1000 },
  erx: { doctor: 60, global: 1500 }, // "doctor" is the clinic: its logins share one day
};

const DAY_SECONDS = 24 * 60 * 60;

function envLimit(name: string, fallback: number): number {
  const raw = Deno.env.get(name);
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function aiDailyLimits(kind: AiKind): { doctor: number; global: number } {
  const k = kind.toUpperCase();
  const d = AI_DAILY_DEFAULTS[kind];
  return { doctor: envLimit(`AI_LIMIT_${k}_DOCTOR_DAILY`, d.doctor), global: envLimit(`AI_LIMIT_${k}_GLOBAL_DAILY`, d.global) };
}

function withBody(res: Response, error: string, code: string): Response {
  return new Response(JSON.stringify({ error, code }), { status: res.status, headers: res.headers });
}

/**
 * Consumes one unit of the daily budget. Returns a ready 429 (or 503 if the limiter is down) when the
 * doctor's own day or the platform-wide day is used up, or null when the call may go ahead.
 * The doctor's limit is checked first, so a blocked abuser never eats the shared budget.
 */
export async function enforceAiDailyBudget(admin: unknown, doctorId: string, kind: AiKind): Promise<Response | null> {
  const limits = aiDailyLimits(kind);

  const mine = await enforceRateLimit(admin, { key: `ai-${kind}:day:doctor:${doctorId}`, limit: limits.doctor, windowSeconds: DAY_SECONDS });
  if (mine) {
    return mine.status === 429
      ? withBody(mine, "You have reached today's AI limit for this feature. It resets tomorrow (5:30 AM IST).", "AI_DAILY_LIMIT")
      : mine;
  }

  const all = await enforceRateLimit(admin, { key: `ai-${kind}:day:global`, limit: limits.global, windowSeconds: DAY_SECONDS });
  if (all) {
    return all.status === 429
      ? withBody(all, "AI is very busy today. Please try again tomorrow, or write it yourself for now.", "AI_PLATFORM_LIMIT")
      : all;
  }
  return null;
}
