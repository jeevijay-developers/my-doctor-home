// The link between a prescription line and the drug it was picked from. A form row is the
// ordinary MedicineFormItem plus ONE screen-only field, `link`: a snapshot of the name and
// strength a pick produced. It is never saved (toMedicineItems builds the stored line itself).
//
// reconcileLink is the ONLY place that decides whether a link is still valid: as soon as the
// name or the strength differs from the snapshot, drug_id and generic leave together, so a line
// never shows an id or a generic name that no longer matches what is written on it.
import type { MedicineFormItem } from "@/components/admin/prescriptions/rxShared";

export type DrugLink = { drug_id: string; generic: string; name: string; strength: string };
export type LinkedItem = MedicineFormItem & { link?: DrugLink };

/** What a pick from the drug master produces; `unit` is absent for forms without a plain unit. */
export type DrugPatch = {
  drug_id: string;
  generic: string;
  name: string;
  strength: string;
  unit?: MedicineFormItem["unit"];
};

/** Drops drug_id, generic and link together once name or strength no longer match the snapshot. */
export function reconcileLink<T extends LinkedItem>(item: T): T {
  const link = item.link;
  if (!link) return item;
  if (item.name === link.name && item.strength === link.strength) return item;
  const rest = { ...item };
  delete rest.link;
  return { ...rest, drug_id: "", generic: "" };
}

/** A pick from the drug master: name, strength, unit, drug_id, generic and link are set together. */
export function applyPick<T extends LinkedItem>(item: T, patch: DrugPatch): T {
  return {
    ...item,
    name: patch.name,
    strength: patch.strength,
    unit: patch.unit ?? "",
    drug_id: patch.drug_id,
    generic: patch.generic,
    link: { drug_id: patch.drug_id, generic: patch.generic, name: patch.name, strength: patch.strength },
  };
}

/** Links a row to a drug using the name and strength it has right now (a clinic catalog item that is linked). */
export function attachLink<T extends LinkedItem>(item: T, drug: { drug_id: string; generic: string }): T {
  return {
    ...item,
    drug_id: drug.drug_id,
    generic: drug.generic,
    link: { drug_id: drug.drug_id, generic: drug.generic, name: item.name, strength: item.strength },
  };
}

/** A stored line that carries a drug_id (or a generic) but has no snapshot yet gets one from itself. */
export function initLink<T extends LinkedItem>(item: T): T {
  if (item.link || (!item.drug_id && !item.generic)) return item;
  return { ...item, link: { drug_id: item.drug_id, generic: item.generic, name: item.name, strength: item.strength } };
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** True for a line that has a generic name and is not already written as that generic. */
export function canUseGeneric(item: Pick<MedicineFormItem, "name" | "strength" | "generic">): boolean {
  const generic = norm(item.generic);
  if (!generic) return false;
  const name = norm(item.name);
  return name !== generic && name !== norm(`${generic} ${item.strength}`);
}

/** "Use generic name": the name becomes the generic; the link survives only while the strength is untouched. */
export function applyGenericName<T extends LinkedItem>(item: T): T {
  const generic = item.generic.trim();
  if (!generic) return item;
  const next: T = { ...item, name: generic };
  if (item.link && item.strength === item.link.strength) next.link = { ...item.link, name: generic };
  return reconcileLink(next);
}
