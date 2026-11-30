import { describe, it, expect } from "vitest";
import { validateLogoFile, logoExtension, LOGO_MAX_BYTES } from "./clinicLogo";

const f = (type: string, size: number, name = "logo") => new File([new Uint8Array(size)], name, { type });

describe("validateLogoFile", () => {
  it("accepts png, jpg and webp up to 1 MB", () => {
    for (const t of ["image/png", "image/jpeg", "image/webp"]) expect(validateLogoFile(f(t, 1000))).toBeNull();
    expect(validateLogoFile(f("image/png", LOGO_MAX_BYTES))).toBeNull();
  });
  it("rejects files over 1 MB", () => {
    expect(validateLogoFile(f("image/png", LOGO_MAX_BYTES + 1))).toMatch(/1 MB/);
  });
  it("rejects svg (the upload bucket does not accept it) and other types", () => {
    expect(validateLogoFile(f("image/svg+xml", 10, "a.svg"))).toMatch(/PNG, JPG or WebP/);
    expect(validateLogoFile(f("application/pdf", 10))).toMatch(/PNG, JPG or WebP/);
  });
  it("derives the extension from the type, not the file name", () => {
    expect(logoExtension(f("image/jpeg", 1, "x.jpeg"))).toBe("jpg");
    expect(logoExtension(f("image/png", 1, "x.exe"))).toBe("png");
    expect(logoExtension(f("image/webp", 1))).toBe("webp");
  });
});
