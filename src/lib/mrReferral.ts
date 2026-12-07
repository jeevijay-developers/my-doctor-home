// MR referral links look like /auth?mode=signup&mr=<CODE>. The code is only a hint kept for the tab session:
// the database (handle_new_user) decides the attribution, so nothing here is trusted.
// (Deliberately ?mr=, never ?ref=: that one belongs to the doctor referral/discount feature.)
const STORAGE_KEY = "doctylia_mr_code";
// "MR" + 6 characters of the booking-token alphabet (no 0, O, 1, I, L), e.g. MR7K2QPX. Mirrors the CHECK on mr_profiles.mr_code.
const CODE_RE = /^MR[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$/;

export function normalizeMrCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/** Remembers a valid ?mr= code until the tab closes (the user may switch between login and signup first). */
export function captureMrCode(raw: string | null | undefined): void {
  const code = normalizeMrCode(raw);
  if (!code) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* storage blocked: attribution is simply skipped */
  }
}

/** Forgets the remembered code once it has been applied (or the doctor is linked another way). */
export function clearStoredMrCode(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}

export function getStoredMrCode(): string | null {
  try {
    return normalizeMrCode(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}
