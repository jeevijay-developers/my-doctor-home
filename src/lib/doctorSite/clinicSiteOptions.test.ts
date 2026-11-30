import { describe, expect, it } from "vitest";
import { clinicSiteOptions, storyParagraphs } from "./clinicSiteOptions";

describe("clinicSiteOptions", () => {
  it("absent columns keep the old behaviour", () => {
    for (const s of [undefined, null, {}, "x", 5]) {
      expect(clinicSiteOptions(s)).toEqual({ logoUrl: "", clinicAbout: "", showDoctors: true, doctorsTitle: "", doctorsSubtitle: "" });
    }
  });
  it("show_doctors is only off when exactly false", () => {
    expect(clinicSiteOptions({ show_doctors: false }).showDoctors).toBe(false);
    expect(clinicSiteOptions({ show_doctors: null }).showDoctors).toBe(true);
    expect(clinicSiteOptions({ show_doctors: true }).showDoctors).toBe(true);
  });
  it("accepts only http(s) logo URLs", () => {
    expect(clinicSiteOptions({ logo_url: " https://x.test/l.png " }).logoUrl).toBe("https://x.test/l.png");
    expect(clinicSiteOptions({ logo_url: "javascript:alert(1)" }).logoUrl).toBe("");
    expect(clinicSiteOptions({ logo_url: "data:image/svg+xml;base64,AA" }).logoUrl).toBe("");
    expect(clinicSiteOptions({ logo_url: 7 }).logoUrl).toBe("");
  });
  it("caps lengths and flattens title/subtitle to one line", () => {
    const o = clinicSiteOptions({ clinic_about: "a".repeat(2000), doctors_title: `${"t".repeat(100)}`, doctors_subtitle: "one\n\ntwo   three" });
    expect(o.clinicAbout).toHaveLength(1500);
    expect(o.doctorsTitle).toHaveLength(80);
    expect(o.doctorsSubtitle).toBe("one two three");
  });
  it("whitespace-only text counts as empty", () => {
    expect(clinicSiteOptions({ clinic_about: "  \n ", doctors_title: "   " })).toMatchObject({ clinicAbout: "", doctorsTitle: "" });
  });
});

describe("storyParagraphs", () => {
  it("splits on blank lines and keeps single line breaks", () => {
    expect(storyParagraphs("One\nstill one\r\n\r\n\n\nTwo\n")).toEqual(["One\nstill one", "Two"]);
    expect(storyParagraphs("   ")).toEqual([]);
  });
});
