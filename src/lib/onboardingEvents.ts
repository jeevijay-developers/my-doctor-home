// Fired (on window) by the doctor onboarding page right after it saves onboarding_completed = true, so
// ProtectedRoute can look the profile up again instead of sending the doctor straight back to /onboarding.
export const ONBOARDING_COMPLETED_EVENT = "doctylia:onboarding-completed";
