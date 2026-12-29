const key = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Past reasons worth offering: short, used at least twice (a one-off website complaint is personal text). */
export function rankReasons(history: string[], typed: string, max = 8): string[] {
  const seen = new Map<string, { label: string; n: number }>();
  for (const raw of history) {
    const label = raw.replace(/\s+/g, " ").trim();
    if (!label || label.length > 60) continue;
    const hit = seen.get(key(label));
    if (hit) hit.n++;
    else seen.set(key(label), { label, n: 1 });
  }
  return [...seen.values()]
    .filter((r) => r.n >= 2 && key(r.label).includes(key(typed)))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    .slice(0, max)
    .map((r) => r.label);
}

/** True when the reason is, word for word, a diagnosis this clinic has written before. */
export const isKnownDiagnosis = (reason: string, diagnoses: string[]) =>
  key(reason) !== "" && diagnoses.some((d) => key(d) === key(reason));
