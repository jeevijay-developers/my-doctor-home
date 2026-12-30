import { SPECIALIZATIONS } from "../specializations";

export type Reason = { label: string; kind: "symptom" | "condition" };
export type ReasonLists = Record<string, Reason[]>;

/**
 * Suggestions per speciality. Empty on purpose: a list is added here only after a doctor has approved its wording
 * (draft in docs/visit-reasons-review.md). A "symptom" never becomes a diagnosis; a "condition" may.
 */
export const APPROVED_REASONS: ReasonLists = {};

export function reasonsFor(speciality: string | null | undefined, lists: ReasonLists = APPROVED_REASONS): Reason[] {
  const wanted = (speciality ?? "").trim().toLowerCase();
  const known = SPECIALIZATIONS.find((s) => s !== "Other" && s.toLowerCase() === wanted);
  return lists[known ?? "General Physician"] ?? [];
}

/** Every approved entry that is a diagnosis in itself, whatever the speciality. */
export const approvedConditions = (lists: ReasonLists = APPROVED_REASONS): string[] =>
  Object.values(lists).flat().filter((r) => r.kind === "condition").map((r) => r.label);
