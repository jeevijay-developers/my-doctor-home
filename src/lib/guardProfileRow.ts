// ProtectedRoute and ProfileProvider both read the signed-in user's own profiles row right after
// login. ProtectedRoute runs first, so it parks its answer here and ProfileProvider's FIRST load
// takes it once instead of asking again. One-shot and short-lived on purpose: realtime refetches,
// manual refetches and anything later always go to the database, and ProtectedRoute itself never
// reads from here (its blocked-wall decision always rests on its own fresh answer).
// Free of any supabase import so it is safe for the entry bundle.

type RowAnswer = { data: Record<string, unknown> | null; error?: unknown };

const MAX_AGE_MS = 5000;
let parked: { userId: string; at: number; answer: Promise<RowAnswer> } | null = null;

export function parkGuardProfileRow(userId: string, answer: PromiseLike<RowAnswer>) {
  const p = Promise.resolve(answer);
  p.catch(() => {}); // a failure is handled by whoever awaits the original promise
  parked = { userId, at: Date.now(), answer: p };
}

/** Takes the parked answer for this user once; null when none, too old or already taken. */
export function takeGuardProfileRow(userId: string): Promise<RowAnswer> | null {
  const e = parked;
  parked = null;
  if (!e || e.userId !== userId || Date.now() - e.at > MAX_AGE_MS) return null;
  return e.answer;
}
