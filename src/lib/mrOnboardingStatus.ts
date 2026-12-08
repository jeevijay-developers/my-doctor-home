import { supabase } from "@/integrations/supabase/client";

export type MrOnboardingState = "complete" | "incomplete" | "error";

// Postgres "undefined_column". Only this error means the onboarding migration has not been applied yet,
// so the MR is treated as complete (as every existing MR was before the column existed).
const UNDEFINED_COLUMN = "42703";

async function readOnce(userId: string): Promise<MrOnboardingState> {
  const { data, error } = await (supabase.from("mr_profiles" as any) as any)
    .select("onboarding_completed")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    const code = (error as { code?: string }).code;
    const msg = String((error as { message?: string }).message ?? "");
    if (code === UNDEFINED_COLUMN || (/onboarding_completed/.test(msg) && /does not exist/i.test(msg))) return "complete";
    return "error";
  }
  // The column is NOT NULL, so a real answer is a boolean; only an explicit false means "not onboarded yet".
  return data && data.onboarding_completed === false ? "incomplete" : "complete";
}

// Reads whether the signed-in MR finished onboarding. Any failure other than "column does not exist"
// is retried once and then reported as "error"; callers must never let an MR in on "error".
export async function readMrOnboarding(userId: string): Promise<MrOnboardingState> {
  const first = await readOnce(userId);
  if (first !== "error") return first;
  await new Promise((r) => setTimeout(r, 400));
  return readOnce(userId);
}
