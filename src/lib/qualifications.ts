export const QUALIFICATION_SUGGESTIONS = [
  "MBBS", "MD", "MS", "DNB", "DM", "MCh", "BDS", "MDS", "BAMS", "BHMS", "BUMS", "BPT", "MPT",
  "DGO", "DCH", "DPM", "DA", "DLO", "DVD", "DOMS", "DDVL", "MRCP", "MRCOG", "FRCS", "FRCP", "FACS", "FCPS", "MSc", "PhD",
];

/** The comma-separated entry being typed: everything after the last comma. */
export function currentQualificationToken(value: string): string {
  return value.slice(value.lastIndexOf(",") + 1).trim();
}

/** Degrees matching the entry being typed, skipping ones already in the list. */
export function suggestQualifications(value: string, limit = 8): string[] {
  const token = currentQualificationToken(value).toLowerCase();
  const used = new Set(
    value.split(",").slice(0, -1).map((p) => p.trim().toLowerCase().replace(/\s*\(.*$/, "")),
  );
  return QUALIFICATION_SUGGESTIONS
    .filter((q) => !used.has(q.toLowerCase()) && (token === "" || q.toLowerCase().startsWith(token)) && q.toLowerCase() !== token)
    .slice(0, limit);
}

/** Replaces the entry being typed with the chosen degree: "MBBS, M" + "MD" -> "MBBS, MD". */
export function applyQualification(value: string, degree: string): string {
  const head = value.slice(0, value.lastIndexOf(",") + 1).trim();
  return head ? `${head} ${degree}` : degree;
}
