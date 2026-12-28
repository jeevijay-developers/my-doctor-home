import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProfile } from "@/hooks/useProfile";
import {
  bumpUse, deleteFavorite, deleteSet, listFavorites, listSets, saveFavorite, saveSet,
  type RxFavorite, type RxSet, type SetPayload,
} from "@/lib/rx/sets";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const NO_FAVORITES: RxFavorite[] = [];
const NO_SETS: RxSet[] = [];

export type RxSetsApi = {
  /** Favourites and sets for the prescribing doctor: the clinic's own plus that doctor's. */
  favorites: RxFavorite[];
  sets: RxSet[];
  loading: boolean;
  /** Only the owner and a doctor login with prescriptions.edit write shortcuts (reception only uses them). */
  canWrite: boolean;
  /** Only the owner may save for the whole clinic. */
  canClinicWide: boolean;
  /** The prescribing doctor the shortcuts are for (null when none is chosen yet). */
  practitionerId: string | null;
  canDelete: (row: { practitioner_id: string | null }) => boolean;
  // Each write resolves to an error message, or null on success.
  addFavorite: (line: MedicineItem, label: string, clinicWide?: boolean) => Promise<string | null>;
  addSet: (input: { name: string; tags: string[]; payload: SetPayload; clinicWide?: boolean }) => Promise<string | null>;
  removeFavorite: (id: string) => Promise<string | null>;
  removeSet: (id: string) => Promise<string | null>;
  markUsed: (kind: "favorite" | "set", id: string) => void;
};

// The clinic's prescribing shortcuts. Nothing is requested while `enabled` is false (smart prescribing off, or
// the form closed), and a failed load is simply "no shortcuts".
export function useRxSets(clinicId: string | null | undefined, enabled: boolean, practitionerId: string | null, isMulti = true): RxSetsApi {
  const { role, can, myPractitionerId } = useProfile();
  const [favorites, setFavorites] = useState<RxFavorite[]>(NO_FAVORITES);
  const [sets, setSets] = useState<RxSet[]>(NO_SETS);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const active = enabled && !!clinicId;

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    if (!active || !clinicId) { setFavorites(NO_FAVORITES); setSets(NO_SETS); setLoading(false); return; }
    setLoading(true);
    const [f, s] = await Promise.all([listFavorites(clinicId), listSets(clinicId)]);
    if (mine !== seq.current) return;
    setFavorites(f);
    setSets(s);
    setLoading(false);
  }, [active, clinicId]);

  useEffect(() => { void reload(); }, [reload]);

  const canClinicWide = role === "owner";
  const canWrite = canClinicWide || (role === "doctor" && !!can?.("prescriptions.edit"));
  const inScope = useCallback(
    // One doctor only: every shortcut of the clinic is theirs, whoever is logged in (reception has no doctor row).
    (r: { practitioner_id: string | null }) => !isMulti || r.practitioner_id === null || r.practitioner_id === practitionerId,
    [practitionerId, isMulti],
  );
  const visibleFavorites = useMemo(() => [...favorites.filter(inScope)].sort((a, b) => b.use_count - a.use_count), [favorites, inScope]);
  const visibleSets = useMemo(() => [...sets.filter(inScope)].sort((a, b) => b.use_count - a.use_count), [sets, inScope]);

  // The doctor a new shortcut belongs to: the prescribing doctor, or the whole clinic (owner only, or when
  // no doctor is chosen yet). A doctor login always writes as itself.
  const scopeFor = (clinicWide?: boolean): { ok: boolean; id: string | null } => {
    if (!canWrite) return { ok: false, id: null };
    if (!canClinicWide) return { ok: !!practitionerId, id: practitionerId };
    return { ok: true, id: clinicWide ? null : practitionerId };
  };

  const afterWrite = async (error: string | null) => { if (!error) await reload(); return error; };
  const REFUSED = "You cannot save shortcuts here.";

  return {
    favorites: visibleFavorites,
    sets: visibleSets,
    loading,
    canWrite,
    canClinicWide,
    practitionerId,
    canDelete: (row) => canWrite && (canClinicWide || (!!myPractitionerId && row.practitioner_id === myPractitionerId)),
    addFavorite: async (line, label, clinicWide) => {
      const scope = scopeFor(clinicWide);
      if (!clinicId || !scope.ok) return REFUSED;
      return afterWrite(await saveFavorite(clinicId, line, label, scope.id));
    },
    addSet: async ({ name, tags, payload, clinicWide }) => {
      const scope = scopeFor(clinicWide);
      if (!clinicId || !scope.ok) return REFUSED;
      return afterWrite(await saveSet(clinicId, { name, tags, payload, practitionerId: scope.id }));
    },
    removeFavorite: async (id) => afterWrite(await deleteFavorite(id)),
    removeSet: async (id) => afterWrite(await deleteSet(id)),
    markUsed: (kind, id) => { void bumpUse(kind, id); },
  };
}
