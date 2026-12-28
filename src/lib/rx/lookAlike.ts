// Two different medicines on one prescription whose names are easy to mix up (pure code). It only informs.
import { normalizeMedicineName } from "@/lib/pharmacy/dispenseMatch";
import { findDuplicateTherapy, type Alert, type SafetyLine } from "./safety";

/** Letters to add, drop or change to turn one name into the other. */
const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
};

/** Hydroxyzine and hydralazine, the best known pair, are three letters apart: long names of one length may be. */
const allowedDistance = (a: string, b: string) => (a.length === b.length && a.length >= 10 ? 3 : 2);

const looksAlike = (a: string, b: string): boolean =>
  a !== b && a.length >= 3 && a.slice(0, 3) === b.slice(0, 3) && editDistance(a, b) <= allowedDistance(a, b);

/** Tall-man lettering: the part where the names differ in capitals ("hydrOXYzine / hydrALAzine"). */
const tallMan = (a: string, b: string): string => {
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start++;
  let end = 0;
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const tall = (s: string) => s.slice(0, start) + s.slice(start, s.length - end).toUpperCase() + s.slice(s.length - end);
  return `${tall(a)} / ${tall(b)}`;
};

/** One info alert per pair of look-alike names, on the later line. The same medicine twice is findDuplicateTherapy's. */
export function findLookAlikes(lines: SafetyLine[]): Alert[] {
  const names = lines.map((l) => normalizeMedicineName(l.name));
  const told = new Set<string>();
  return lines.flatMap((l, i) => names.slice(0, i).flatMap((other, j): Alert[] => {
    const pair = [other, names[i]].sort().join("|");
    if (told.has(pair) || !looksAlike(other, names[i]) || findDuplicateTherapy([lines[j], l], [], "").length > 0) return [];
    told.add(pair);
    return [{
      tier: "info", code: "LOOK_ALIKE", line: i, source: "look_alike",
      message: `Look-alike names: ${tallMan(other, names[i])}. Check that each is the medicine you mean.`,
    }];
  }));
}
