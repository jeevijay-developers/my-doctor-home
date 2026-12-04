// The narrow review rows shared by the Reviews page (stats, doctor filter) and My Website (hero
// text, section count), read once through the admin cache instead of once per screen. Anything a
// list needs beyond these columns (names, text) is paged separately.
import { supabase } from "@/integrations/supabase/client";
import { fetchAdminQuery, invalidateAdminQuery } from "@/lib/adminQuery";

export type ReviewSummaryRow = {
  id: string; rating: number; is_visible: boolean; is_verified: boolean; is_pinned: boolean;
  practitioner_id: string | null;
};

// Safety cap: a clinic with more reviews than this still gets figures from the newest ones.
export const REVIEW_SUMMARY_LIMIT = 5000;

export const reviewSummaryKey = (doctorId: string) => `reviews|${doctorId}|summary`;

export const fetchReviewSummary = async (doctorId: string): Promise<ReviewSummaryRow[]> => {
  const { data, error } = await supabase
    .from("reviews")
    .select("id, rating, is_visible, is_verified, is_pinned, practitioner_id")
    .eq("doctor_id", doctorId)
    .order("created_at", { ascending: false })
    .limit(REVIEW_SUMMARY_LIMIT);
  if (error) throw error;
  return (data || []) as ReviewSummaryRow[];
};

/** Cached read for non-hook callers. */
export const loadReviewSummary = (doctorId: string) =>
  fetchAdminQuery(reviewSummaryKey(doctorId), () => fetchReviewSummary(doctorId));

/** Call after any review change (pin, hide). */
export const invalidateReviews = (doctorId: string) => invalidateAdminQuery(`reviews|${doctorId}|`);
