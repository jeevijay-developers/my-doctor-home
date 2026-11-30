import { describe, expect, it } from "vitest";
import {
  canReview, canSubmitVerification, parseVerificationStatus, validateCertificate, validateReview,
  validateSubmission, verificationErrorMessage,
} from "./doctorVerification";

describe("doctorVerification", () => {
  it("parses unknown values as unverified", () => {
    expect(parseVerificationStatus("verified")).toBe("verified");
    expect(parseVerificationStatus(null)).toBe("unverified");
    expect(parseVerificationStatus("approved")).toBe("unverified");
  });

  it("lets only unverified and rejected doctors submit", () => {
    expect(canSubmitVerification("unverified")).toBe(true);
    expect(canSubmitVerification("rejected")).toBe(true);
    expect(canSubmitVerification("pending")).toBe(false);
    expect(canSubmitVerification("verified")).toBe(false);
  });

  it("allows only pending to be decided and verified to be revoked", () => {
    expect(canReview("pending", "verified")).toBe(true);
    expect(canReview("pending", "rejected")).toBe(true);
    expect(canReview("verified", "rejected")).toBe(true);
    expect(canReview("verified", "verified")).toBe(false);
    expect(canReview("unverified", "verified")).toBe(false);
    expect(canReview("rejected", "verified")).toBe(false);
  });

  it("needs a registration number and a council", () => {
    expect(validateSubmission({ registrationNumber: " ", council: "Delhi Medical Council" }).errors.registration).toBeTruthy();
    expect(validateSubmission({ registrationNumber: "12345", council: "x" }).errors.council).toBeTruthy();
    expect(validateSubmission({ registrationNumber: "12345", council: "x".repeat(121) }).ok).toBe(false);
    expect(validateSubmission({ registrationNumber: "12345", council: "Delhi Medical Council" }).ok).toBe(true);
  });

  it("checks the certificate type and size", () => {
    expect(validateCertificate({ size: 1000, type: "application/pdf" })).toBeNull();
    expect(validateCertificate({ size: 1000, type: "image/gif" })).toBeTruthy();
    expect(validateCertificate({ size: 11 * 1024 * 1024, type: "image/png" })).toBeTruthy();
  });

  it("requires a reason to reject", () => {
    expect(validateReview("rejected", "  ")).toBeTruthy();
    expect(validateReview("rejected", "Number does not match the council list")).toBeNull();
    expect(validateReview("verified", "")).toBeNull();
    expect(validateReview("verified", "x".repeat(501))).toBeTruthy();
  });

  it("maps database errors to plain text", () => {
    expect(verificationErrorMessage("INVALID_STATE")).toMatch(/already been handled/);
    expect(verificationErrorMessage("boom")).toMatch(/try again/);
  });
});
