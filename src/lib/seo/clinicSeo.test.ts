import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClinicBody } from "./clinicBody";
import {
  buildDoctorJsonLd, buildDoctorMeta, seoClinicName,
} from "./doctorSeo";
import { jsonForScript } from "./injectHead";

const origin = "https://doctylia.com";
const profile = {
  slug: "sharma-clinic", full_name: "anita sharma", display_name: "Anita Sharma", clinic_name: "Sharma Clinic",
  specialization: "Dentist", city: "Kota", state: "Rajasthan", address: "12 Gandhi Marg", phone: "9876543210",
  profile_photo_url: "https://cdn.example.com/owner.jpg",
};
const BIO = "Ravi treats children and adults with braces and aligners and has done so for ten years.";
const pA: any = { id: "p1", slug: "anita", display_name: "Anita Sharma", specialization: "Dentist", bio: BIO, is_active: true, consultation_fee: 500 };
const pB: any = { id: "p2", slug: "ravi", display_name: "Ravi Kumar", specialization: "ENT", bio: "", is_active: true, consultation_fee: 500 };
const team = [pA, pB];
const row = (pid: string, day: number, s: string, e: string) => ({ practitioner_id: pid, day_of_week: day, is_open: true, start_time: s, end_time: e, start_time_2: null, end_time_2: null });

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("../siteSwitches");
});

describe("team clinic meta", () => {
  it("title: clinic name, up to 3 distinct specialties, city", () => {
    const four = [
      { ...pA, specialization: "Dentist" }, { ...pB, specialization: "ENT" },
      { id: "p3", slug: "c", display_name: "C", specialization: "dentist" }, { id: "p4", slug: "d", display_name: "D", specialization: "Skin" },
      { id: "p5", slug: "e", display_name: "E", specialization: "Heart" },
    ];
    expect(buildDoctorMeta({ origin, profile, practitioners: four } as never).title).toBe("Sharma Clinic - Dentist, ENT, Skin in Kota | Doctylia");
  });
  it("falls back to the owner's name (Dr. exactly once) when there is no clinic_name", () => {
    const p = { ...profile, clinic_name: "  " };
    expect(seoClinicName(p)).toBe("Dr. Anita Sharma");
    expect(buildDoctorMeta({ origin, profile: p, practitioners: team } as never).title).toBe("Dr. Anita Sharma - Dentist, ENT in Kota | Doctylia");
    expect(seoClinicName({ ...p, display_name: "Dr. Anita Sharma" })).toBe("Dr. Anita Sharma");
  });
  it("omits the specialty and city parts when missing", () => {
    const noSpec = team.map((p) => ({ ...p, specialization: null }));
    const m = buildDoctorMeta({ origin, profile: { ...profile, city: null }, practitioners: noSpec } as never);
    expect(m.title).toBe("Sharma Clinic | Doctylia");
    expect(m.description).toBe("Sharma Clinic has 2 doctors. Book an appointment online and see timings, fees, services and patient reviews on Doctylia.");
  });
  it("description names the clinic and the doctor count", () => {
    const m = buildDoctorMeta({ origin, profile, practitioners: team } as never);
    expect(m.description).toContain("Sharma Clinic in Kota has 2 doctors (Dentist, ENT)");
  });
  it("custom seo_title / seo_description still win", () => {
    const m = buildDoctorMeta({ origin, profile, practitioners: team, settings: { seo_title: " My title ", seo_description: " My text " } } as never);
    expect(m.title).toBe("My title");
    expect(m.description).toBe("My text");
  });
  it("the owner's bio is never the clinic description", () => {
    const m = buildDoctorMeta({ origin, profile: { ...profile, bio: "I am the owner and this is my personal story." }, practitioners: team } as never);
    expect(m.description).not.toContain("personal story");
  });
  it("og:image: hero photo, then clinic gallery photo, then the owner's portrait", () => {
    const img = (extra: object) => buildDoctorMeta({ origin, profile, practitioners: team, ...extra } as never).image;
    expect(img({ settings: { hero_photo_url: "https://cdn.example.com/hero.jpg" }, clinicImage: "https://cdn.example.com/g.jpg" })).toBe("https://cdn.example.com/hero.jpg");
    expect(img({ settings: {}, clinicImage: "https://cdn.example.com/g.jpg" })).toBe("https://cdn.example.com/g.jpg");
    expect(img({ settings: { hero_photo_url: "  " }, clinicImage: null })).toBe("https://cdn.example.com/owner.jpg");
    expect(img({})).toBe("https://cdn.example.com/owner.jpg");
  });
  it("a deactivated second doctor falls back to the single-doctor output, byte for byte", () => {
    const single = buildDoctorMeta({ origin, profile } as never);
    expect(buildDoctorMeta({ origin, profile, practitioners: [pA, { ...pB, is_active: false }] } as never)).toEqual(single);
    expect(single.title).toBe("Dr. Anita Sharma - Dentist in Kota | Doctylia");
    const ldSingle = JSON.stringify(buildDoctorJsonLd({ origin, profile } as never));
    expect(JSON.stringify(buildDoctorJsonLd({ origin, profile, practitioners: [pA, { ...pB, is_active: false }] } as never))).toBe(ldSingle);
  });
  it("2 active but 1 unlisted still counts as a team clinic", () => {
    const m = buildDoctorMeta({ origin, profile, practitioners: [pA, { ...pB, directory_listed: false }] } as never);
    expect(m.title).toBe("Sharma Clinic - Dentist, ENT in Kota | Doctylia");
  });
});

describe("team clinic JSON-LD", () => {
  const ld = (extra: object = {}): any => buildDoctorJsonLd({ origin, profile, practitioners: team, ...extra } as never);

  it("main node is the clinic itself", () => {
    const main = ld()["@graph"][0];
    expect(main["@type"]).toEqual(["MedicalClinic", "MedicalBusiness"]);
    expect(main.name).toBe("Sharma Clinic");
    expect(main.address.addressLocality).toBe("Kota");
    expect(main.telephone).toBe("9876543210");
    // Changed deliberately: the clinic lists the specialties of all its doctors (not the owner's alone).
    expect(main.medicalSpecialty).toEqual(["Dentist", "ENT"]);
  });
  it("drops the clinic-level aggregateRating even when the clinic has reviews", () => {
    expect(ld({ reviews: [{ rating: 5 }, { rating: 4 }] })["@graph"][0].aggregateRating).toBeUndefined();
  });
  it("keeps the single-doctor rating for a single-doctor clinic", () => {
    const single: any = buildDoctorJsonLd({ origin, profile, reviews: [{ rating: 5 }] } as never);
    expect(single["@graph"][0].aggregateRating.ratingValue).toBe("5.0");
  });
  it("priceRange is a range of the doctors' fees, never the owner's single fee, and absent when all equal or unknown", () => {
    const withFee = ld({ practitioners: [pA, { ...pB, consultation_fee: 900 }], profile: { ...profile, consultation_fee: 200 } });
    expect(withFee["@graph"][0].priceRange).toBe("₹500-₹900");
    expect(ld({ profile: { ...profile, consultation_fee: 200 } })["@graph"][0].priceRange).toBeUndefined();
    expect(ld({ practitioners: [{ ...pA, consultation_fee: null }, { ...pB, consultation_fee: undefined }] })["@graph"][0].priceRange).toBeUndefined();
  });
  it("openingHoursSpecification comes from the clinic's hours, and is absent without rows", () => {
    expect(ld()["@graph"][0].openingHoursSpecification).toBeUndefined();
    const hours = ld({ workingHours: [row("p1", 1, "09:00", "13:00"), row("p2", 1, "10:00", "14:00")] })["@graph"][0].openingHoursSpecification;
    expect(hours).toEqual([{ "@type": "OpeningHoursSpecification", dayOfWeek: "Monday", opens: "09:00", closes: "14:00" }]);
  });
  it("logo only when the settings carry one", () => {
    expect(ld()["@graph"][0].logo).toBeUndefined();
    expect(ld({ settings: { logo_url: "https://cdn.example.com/logo.png" } })["@graph"][0].logo).toBe("https://cdn.example.com/logo.png");
  });
  it("embeds listed doctors only (an opted-out doctor is not advertised); ids and urls point at the clinic page, never a doctor page", () => {
    const g = ld({ practitioners: [pA, pB, { id: "p3", slug: "hidden", display_name: "Hidden Doc", is_active: true, directory_listed: false }] })["@graph"][0];
    expect(g.member.map((m: any) => m["@id"])).toEqual([
      "https://doctylia.com/dr/sharma-clinic#physician-anita",
      "https://doctylia.com/dr/sharma-clinic#physician-ravi",
    ]);
    for (const m of g.member) {
      expect(m.url).toBe("https://doctylia.com/dr/sharma-clinic#doctors");
      expect(m.worksFor).toEqual({ "@id": "https://doctylia.com/dr/sharma-clinic#clinic" });
    }
    expect(JSON.stringify(g)).not.toContain("/doctor/");
  });
  it("members carry the bio (plain, cut at a word), registration identifier and credentials when present", () => {
    const long = `${"word ".repeat(120)}end`;
    const g = ld({ practitioners: [{ ...pA, bio: long, registration_number: "R-9", qualifications: "BDS, MDS (Ortho)" }, pB] })["@graph"][0];
    const [a, b] = g.member;
    expect(a.description.length).toBeLessThanOrEqual(300);
    expect(a.description).toMatch(/^(word ){10,}word$/);
    expect(a.identifier).toEqual({ "@type": "PropertyValue", name: "Medical registration number", value: "R-9" });
    expect(a.hasCredential.map((c: any) => c.name)).toEqual(["BDS", "MDS (Ortho)"]);
    expect(b.description).toBeUndefined();
    expect(b.identifier).toBeUndefined();
    expect(b.hasCredential).toBeUndefined();
  });
  it("og:image: hero photo, then the clinic logo, then a gallery photo, then the owner's portrait", () => {
    const img = (settings: any, clinicImage?: string) => buildDoctorMeta({ origin, profile, practitioners: team, settings, clinicImage } as never).image;
    expect(img({ hero_photo_url: "https://x.test/h.jpg", logo_url: "https://x.test/l.png" }, "https://x.test/g.jpg")).toBe("https://x.test/h.jpg");
    expect(img({ logo_url: "https://x.test/l.png" }, "https://x.test/g.jpg")).toBe("https://x.test/l.png");
    expect(img({}, "https://x.test/g.jpg")).toBe("https://x.test/g.jpg");
    expect(img({})).toBe("https://cdn.example.com/owner.jpg");
  });
  it("no hub crumbs while the directory is hidden; crumb uses the clinic name", async () => {
    vi.resetModules();
    vi.doMock("../siteSwitches", () => ({ DIRECTORY_HIDDEN: true }));
    const mod = await import("./doctorSeo");
    const out: any = mod.buildDoctorJsonLd({ origin, profile, practitioners: team } as never);
    const crumbs = out["@graph"][1].itemListElement.map((c: any) => [c.name, c.item]);
    expect(crumbs).toEqual([["Doctylia", "https://doctylia.com/"], ["Sharma Clinic", "https://doctylia.com/dr/sharma-clinic"]]);
  });
  it("hub crumbs are present when the directory is live", async () => {
    vi.resetModules();
    vi.doMock("../siteSwitches", () => ({ DIRECTORY_HIDDEN: false }));
    const mod = await import("./doctorSeo");
    const out: any = mod.buildDoctorJsonLd({ origin, profile, practitioners: team } as never);
    expect(out["@graph"][1].itemListElement.map((c: any) => c.name)).toEqual(["Doctylia", "Doctors", "Kota", "Sharma Clinic"]);
  });
  it("special characters in names stay data: serialised JSON never contains a raw '<'", () => {
    const evil = { ...pB, display_name: "Ravi </script><img src=x> & Co", specialization: "ENT \"quoted\"" };
    const out = buildDoctorJsonLd({ origin, profile: { ...profile, clinic_name: "A </script> Clinic" }, practitioners: [pA, evil] } as never);
    const text = jsonForScript(out);
    expect(text).not.toContain("<");
    expect(JSON.parse(text)["@graph"][0].name).toBe("A </script> Clinic");
  });
});

describe("buildClinicBody (crawler HTML)", () => {
  const body = (extra: object = {}) =>
    buildClinicBody({ profile, description: "Desc", practitioners: team, services: [{ name: "Braces", price: 4000 }], workingHours: [row("p1", 1, "09:00", "13:00")], ...extra } as never);

  it("lists every active listed doctor by name (no link to a doctor page), plus services, hours, address and phone", () => {
    const html = body();
    expect(html).toContain("<strong>Dr. Anita Sharma</strong>");
    expect(html).toContain("<strong>Dr. Ravi Kumar</strong>");
    expect(html).not.toContain("/doctor/");
    expect(html).toContain("<h1>Sharma Clinic - Dentist, ENT</h1>");
    expect(html).toContain("Braces - &#8377;4000");
    expect(html).toContain("Monday: 9:00 AM - 1:00 PM");
    expect(html).toContain("Address: 12 Gandhi Marg, Kota, Rajasthan");
    expect(html).toContain("Phone: 9876543210");
  });
  it("leaves out unlisted and deactivated doctors", () => {
    const html = body({ practitioners: [pA, pB, { id: "p3", slug: "gone", display_name: "Gone Doc", is_active: false }, { id: "p4", slug: "hid", display_name: "Hid Doc", directory_listed: false }] });
    expect(html).not.toContain("Gone Doc");
    expect(html).not.toContain("Hid Doc");
  });
  it("shows the full bio (up to 500 characters, cut at a word) and nothing for an empty bio", () => {
    expect(body()).toContain(`<p>${BIO}</p>`);
    const long = `${"word ".repeat(200)}end`;
    const html = body({ practitioners: [{ ...pA, bio: long }, pB] });
    const shown = html.match(/<p>((?:word )+word)\.\.\.<\/p>/)![1];
    expect(shown.length).toBeLessThanOrEqual(500);
    expect(shown.length).toBeGreaterThan(450);
    expect(body()).not.toContain("<p></p>");
    expect(body({ practitioners: [{ ...pA, bio: "   " }, pB] })).not.toContain("<p></p>");
  });
  it("carries qualifications, experience and fee in the doctor's line", () => {
    const html = body({ practitioners: [{ ...pA, qualifications: "BDS, MDS", experience_years: 12 }, pB] });
    expect(html).toContain("Dentist, BDS, MDS, 12+ years of experience, consultation fee ₹500");
  });
  it("handles 9+ doctors", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, slug: `d${i}`, display_name: `Doc ${i}`, specialization: "GP", is_active: true }));
    const html = body({ practitioners: many });
    expect(html.match(/<strong>/g)).toHaveLength(12);
    expect(html).toContain("with 12 doctors");
  });
  it("has no directory (hub) links while the directory is hidden", async () => {
    vi.resetModules();
    vi.doMock("../siteSwitches", () => ({ DIRECTORY_HIDDEN: true }));
    const { buildClinicBody: hiddenBody } = await import("./clinicBody");
    const html = hiddenBody({ profile, description: "Desc", practitioners: team, services: [{ name: "Braces", price: 4000 }], workingHours: [row("p1", 1, "09:00", "13:00")] } as never);
    expect(html).not.toContain("/doctors");
  });
  it("links to the directory when the directory is live", async () => {
    vi.resetModules();
    vi.doMock("../siteSwitches", () => ({ DIRECTORY_HIDDEN: false }));
    const { buildClinicBody: liveBody } = await import("./clinicBody");
    const html = liveBody({ profile, description: "Desc", practitioners: team, services: [{ name: "Braces", price: 4000 }], workingHours: [row("p1", 1, "09:00", "13:00")] } as never);
    expect(html).toContain('href="/doctors"');
  });
  it("escapes hostile names, bios and services", () => {
    const evil = { ...pA, display_name: "<img src=x onerror=alert(1)> Doc", bio: "<script>alert(2)</script> & more text that goes on", slug: "a\"b" };
    const html = body({ practitioners: [evil, pB], services: [{ name: "<b>X</b>" }], profile: { ...profile, clinic_name: "<i>Clinic</i>", address: "1 <x> Road" } });
    expect(html).not.toMatch(/<(img|script|b|i|x)[ >]/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("/doctor/");
  });
  it("renders without optional parts (no hours, services, phone)", () => {
    const html = body({ services: [], workingHours: [], profile: { ...profile, phone: null, address: null, city: null, state: null } });
    expect(html).not.toContain("Clinic hours");
    expect(html).not.toContain("<h2>Services");
    expect(html).not.toContain("Phone:");
    expect(html).toContain("Our doctors");
  });
});
