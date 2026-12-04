// Referral codes arrive as /auth?ref=CODE. They are only a hint: the server (handle_new_user) validates the
// code against an approved MR and writes the attribution itself, so nothing here is trusted.
const STORAGE_KEY = "doctylia_mr_ref";
const CODE_RE = /^[A-Z0-9]{6,12}$/;

export function normalizeReferralCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/** Remembers a valid ?ref= code for the rest of the tab session (the user may switch tabs/modes before signing up). */
export function captureReferralCode(raw: string | null | undefined): void {
  const code = normalizeReferralCode(raw);
  if (!code) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* storage blocked: attribution is simply skipped */
  }
}

export function getStoredReferralCode(): string | null {
  try {
    return normalizeReferralCode(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}
