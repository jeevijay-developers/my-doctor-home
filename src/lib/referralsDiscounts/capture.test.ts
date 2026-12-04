import { beforeEach, describe, expect, it } from "vitest";
import {
  REFERRAL_STORAGE_KEY, REFERRAL_TTL_MS, captureReferralFromUrl, clearStoredReferral, getStoredReferral,
  isTerminalClaimCode, normalizeReferralCode, referralLink, referralWhatsAppUrl, storeReferral,
} from "./capture";

describe("referral capture", () => {
  beforeEach(() => localStorage.clear());

  it("normalises and validates codes", () => {
    expect(normalizeReferralCode(" ab12cd34 ")).toBe("AB12CD34");
    for (const bad of ["abc", "ABCDEFGHIJKLM", "AB 12", "AB-12CD", "", null, undefined]) {
      expect(normalizeReferralCode(bad as string | null)).toBeNull();
    }
  });

  it("captures ?ref= from the URL and stores it upper-case", () => {
    expect(captureReferralFromUrl("?mode=signup&ref=k3m9xq2p")).toBe(true);
    expect(getStoredReferral()).toBe("K3M9XQ2P");
  });

  it("ignores a missing or invalid ref and never overwrites a valid one with garbage", () => {
    storeReferral("GOODCODE");
    expect(captureReferralFromUrl("?ref=<script>")).toBe(false);
    expect(captureReferralFromUrl("?x=1")).toBe(false);
    expect(getStoredReferral()).toBe("GOODCODE");
  });

  it("expires after 30 days", () => {
    const t0 = 1_000_000_000_000;
    storeReferral("GOODCODE", t0);
    expect(getStoredReferral(t0 + REFERRAL_TTL_MS - 1)).toBe("GOODCODE");
    expect(getStoredReferral(t0 + REFERRAL_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem(REFERRAL_STORAGE_KEY)).toBeNull();
  });

  it("drops corrupt entries and can be cleared", () => {
    localStorage.setItem(REFERRAL_STORAGE_KEY, "{not json");
    expect(getStoredReferral()).toBeNull();
    storeReferral("GOODCODE");
    clearStoredReferral();
    expect(getStoredReferral()).toBeNull();
  });

  it("knows terminal claim codes", () => {
    expect(isTerminalClaimCode("ALREADY_PAID")).toBe(true);
    expect(isTerminalClaimCode("RATE_LIMITED")).toBe(false);
    expect(isTerminalClaimCode(undefined)).toBe(false);
  });

  it("builds share links", () => {
    expect(referralLink("https://x.test", "ABCD1234")).toBe("https://x.test/auth?mode=signup&ref=ABCD1234");
    expect(referralWhatsAppUrl("https://x.test/a?b=1")).toContain(encodeURIComponent("https://x.test/a?b=1"));
  });
});
