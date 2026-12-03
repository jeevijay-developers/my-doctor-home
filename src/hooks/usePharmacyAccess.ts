import { useProfile } from "./useProfile";
import { useFeatureAccess } from "./useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import type { PermissionKey } from "@/lib/staffPermissions";

const PHARMACY_KEYS: PermissionKey[] = ["pharmacy.view", "pharmacy.manage", "pharmacy.purchase", "pharmacy.dispense"];

export function usePharmacyAccess() {
  const { isStaff, can, loading: profileLoading } = useProfile();
  const { hasFeature, loading: featureLoading } = useFeatureAccess();

  const loading = profileLoading || featureLoading;
  const hasFeat = hasFeature(FEATURE_KEYS.PHARMACY);
  const hasAnyPermission = !isStaff || PHARMACY_KEYS.some((k) => can(k));
  const visible = !loading && hasFeat && hasAnyPermission;

  return { visible, loading, hasFeature: hasFeat, hasAnyPermission };
}
