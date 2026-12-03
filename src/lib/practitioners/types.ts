import type { Database, Tables } from "@/integrations/supabase/types";

export type Practitioner = Tables<"practitioners">;

// Hand-written rather than derived: the generated RPC return types drop nullability
// (every column comes back as non-null) and get_clinic_doctor_access returns plain Json.
// The key checks below keep PublicPractitioner in step with the generated shape.
export interface PublicPractitioner {
  id: string; display_name: string; slug: string; specialization: string | null; qualifications: string | null;
  experience_years: number | null; bio: string | null; photo_url: string | null; registration_number: string | null;
  consultation_fee: number | null; slot_duration_minutes: number | null; online_booking: boolean; bookable: boolean;
  is_primary: boolean; is_owner: boolean; sort_order: number;
  /** Listed in the directory. */
  directory_listed: boolean;
  /** Visible reviews written for this doctor (reviews for the clinic as a whole are not counted). */
  review_count: number; avg_rating: number | null;
}

/** Shape of the jsonb returned by get_clinic_doctor_access(_doctor_id). */
export interface ClinicDoctorAccess {
  enabled: boolean; has_feature: boolean;
  /** Doctors this clinic may have (override or the plan's platform maximum; 1 without the feature). */
  seat_limit: number | null;
  /** Doctors in use. */
  seats_used: number;
  /** Multiple doctors comes with the plan (Premium or trial); no extra cost. Absent on an older database: read it with `includedInPlan`. */
  included_in_plan?: boolean;
  /** Where `seat_limit` comes from: the platform maximum ('plan') or a superadmin's per-clinic override. */
  doctor_limit_source?: "plan" | "override";
  /** Older databases also send these; seats are no longer sold, so nothing reads them. */
  extra_seats?: number; seat_max?: number;
}

/** True when the limit comes with the plan. An older answer without the flag counts as included when more than one doctor is allowed. */
export const includedInPlan = (a: ClinicDoctorAccess | null | undefined): boolean =>
  !!a && (a.included_in_plan ?? (a.seat_limit ?? 0) > 1);

type GeneratedPublicPractitioner = Database["public"]["Functions"]["get_public_practitioners"]["Returns"][number];
type AssertNever<T extends never> = T;
// Fails to compile if the RPC gains or loses a column without this interface following.
export type _PublicPractitionerKeysMatch = [
  AssertNever<Exclude<keyof GeneratedPublicPractitioner, keyof PublicPractitioner>>,
  AssertNever<Exclude<keyof PublicPractitioner, keyof GeneratedPublicPractitioner>>,
];
