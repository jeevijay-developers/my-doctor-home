// Fired (on window) by the doctor onboarding page right after it saves onboarding_completed = true, so
// ProtectedRoute can look the profile up again instead of sending the doctor straight back to /onboarding.
export const ONBOARDING_COMPLETED_EVENT = "doctylia:onboarding-completed";

// Same idea for MRs: fired by /mr/onboarding when the MR clicks "Go to dashboard" after the save, so MrRoute reads the
// fresh onboarding state (the router reuses one MrRoute instance across /mr/onboarding and /mr, which kept the old answer).
export const MR_ONBOARDING_COMPLETED_EVENT = "doctylia:mr-onboarding-completed";
