export type VerificationStatus = "unverified" | "pending" | "verified" | "rejected";
export type ReviewDecision = "verified" | "rejected";

export const COUNCIL_MIN = 2;
export const COUNCIL_MAX = 120;
export const NOTE_MAX = 500;
export const CERT_MAX_BYTES = 10 * 1024 * 1024;
export const CERT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export const parseVerificationStatus = (v: unknown): VerificationStatus =>
  v === "pending" || v === "verified" || v === "rejected" ? v : "unverified";

export const canSubmitVerification = (s: VerificationStatus) => s === "unverified" || s === "rejected";

// Mirrors review_doctor_verification: pending can be decided, a verified doctor can be revoked.
export const canReview = (from: VerificationStatus, decision: ReviewDecision) =>
  (from === "pending" && (decision === "verified" || decision === "rejected")) ||
  (from === "verified" && decision === "rejected");

export const validateSubmission = (input: { registrationNumber?: string | null; council?: string | null }) => {
  const errors: { registration?: string; council?: string } = {};
  if (!(input.registrationNumber ?? "").trim()) {
    errors.registration = "Add your medical registration number in your profile first.";
  }
  const council = (input.council ?? "").trim();
  if (council.length < COUNCIL_MIN) errors.council = "Enter the medical council that registered you.";
  else if (council.length > COUNCIL_MAX) errors.council = `Keep the council name under ${COUNCIL_MAX} characters.`;
  return { ok: Object.keys(errors).length === 0, errors };
};

export const validateCertificate = (file: { size: number; type: string }) => {
  if (!CERT_TYPES.includes(file.type)) return "Upload a PDF, JPG, PNG or WebP file.";
  if (file.size > CERT_MAX_BYTES) return "The file must be 10 MB or smaller.";
  return null;
};

export const validateReview = (decision: ReviewDecision, note: string) => {
  const n = note.trim();
  if (decision === "rejected" && !n) return "Tell the doctor why, so they can correct it.";
  if (n.length > NOTE_MAX) return `Keep the note under ${NOTE_MAX} characters.`;
  return null;
};

export const STATUS_LABEL: Record<VerificationStatus, string> = {
  unverified: "Not verified",
  pending: "Under review",
  verified: "Registration verified",
  rejected: "Could not be verified",
};

export const VERIFIED_BADGE_TEXT = "Registration verified by Doctylia";

const ERROR_TEXT: Record<string, string> = {
  INVALID_STATE: "This request has already been handled. Refresh to see the latest status.",
  REGISTRATION_REQUIRED: "Add your medical registration number in your profile first.",
  COUNCIL_INVALID: "Enter the medical council that registered you.",
  CERTIFICATE_PATH_INVALID: "The certificate upload was not accepted. Please upload it again.",
  NOT_AUTHORIZED: "You do not have permission to do this.",
  SELF_REVIEW: "You cannot review your own registration.",
  NOTE_REQUIRED: "Tell the doctor why, so they can correct it.",
  NOTE_TOO_LONG: `Keep the note under ${NOTE_MAX} characters.`,
  NOT_FOUND: "Doctor not found.",
};

export const verificationErrorMessage = (message: string | null | undefined) => {
  const code = Object.keys(ERROR_TEXT).find((k) => (message ?? "").includes(k));
  return code ? ERROR_TEXT[code] : "Something went wrong. Please try again.";
};
