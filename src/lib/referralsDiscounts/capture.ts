// Referral capture: a doctor shares /auth?mode=signup&ref=CODE. The code is kept in localStorage until the
// new doctor is signed in, then claimed once through the claim_referral RPC (see useClaimPendingReferral).
// Nothing here is trusted: the server validates the code again.
export const REFERRAL_STORAGE_KEY = "doctylia_ref";
export const REFERRAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_RE = /^[A-Z0-9]{4,12}$/;

/** Upper-cases and trims; returns null for anything that is not a plausible code. */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored code if it is valid and under 30 days old; an expired or corrupt entry is removed. */
export function getStoredReferral(now: number = Date.now()): string | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: unknown; at?: unknown };
    const code = normalizeReferralCode(typeof parsed.code === "string" ? parsed.code : null);
    const at = typeof parsed.at === "number" ? parsed.at : NaN;
    if (!code || !Number.isFinite(at) || now - at > REFERRAL_TTL_MS || at > now + 60_000) {
      s.removeItem(REFERRAL_STORAGE_KEY);
      return null;
    }
    return code;
  } catch {
    try { s.removeItem(REFERRAL_STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }
}

/** Saves a code. A garbage value never replaces a valid stored one. Returns true when stored. */
export function storeReferral(raw: string | null | undefined, now: number = Date.now()): boolean {
  const code = normalizeReferralCode(raw);
  const s = storage();
  if (!code || !s) return false;
  try {
    s.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ code, at: now }));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredReferral(): void {
  try { storage()?.removeItem(REFERRAL_STORAGE_KEY); } catch { /* ignore */ }
}

/** Reads ?ref= from a URL search string and stores it. Call once, early, on any landing page. */
export function captureReferralFromUrl(search: string = typeof window !== "undefined" ? window.location.search : ""): boolean {
  try {
    return storeReferral(new URLSearchParams(search).get("ref"));
  } catch {
    return false;
  }
}

/** Codes after which retrying can never succeed: the stored code is dropped. Anything else is transient. */
export const TERMINAL_CLAIM_CODES: readonly string[] = [
  "ALREADY_REFERRED", "ALREADY_PAID", "CLAIM_WINDOW_PASSED", "INVALID_CODE", "PROGRAM_OFF", "NOT_A_DOCTOR",
];
export const isTerminalClaimCode = (code: string | undefined): boolean => !!code && TERMINAL_CLAIM_CODES.includes(code);

export function referralLink(origin: string, code: string): string {
  return `${origin}/auth?mode=signup&ref=${encodeURIComponent(code)}`;
}

export function referralWhatsAppUrl(link: string): string {
  const text = `I use Doctylia to run my clinic and take online bookings. Sign up with my link: ${link}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
