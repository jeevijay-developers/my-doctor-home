import { describe, it, expect, beforeEach } from "vitest";
import {
  MIN_BIO_CHARS, bioLength, bioNote, clinicCompleteness, completenessChipLabel, dismissProfileNudge,
  doctorsNeedingProfileWork, isProfileNudgeDismissed, practitionerCompleteness,
} from "./profileCompleteness";

const full = {
  display_name: "Dr. A", photo_url: "x.jpg", bio: "b".repeat(80), specialization: "ENT", qualifications: "MS",
  experience_years: 5, consultation_fee: 500, registration_number: "R1", directory_listed: true,
};

describe("profileCompleteness", () => {
  it("the good-minimum bio length is 60", () => {
    expect(MIN_BIO_CHARS).toBe(60);
  });

  it("a full profile is 100%", () => {
    const c = practitionerCompleteness(full);
    expect(c.percent).toBe(100);
    expect(c.missing).toEqual([]);
    expect(c.hasGoodBio).toBe(true);
    expect(completenessChipLabel(c)).toBe("Profile 100%");
    expect(bioNote(c)).toBeNull();
  });

  it("an empty profile lists everything and asks for a bio", () => {
    const c = practitionerCompleteness({});
    expect(c.percent).toBe(0);
    expect(c.missing).toHaveLength(7);
    expect(c.hasGoodBio).toBe(false);
    expect(completenessChipLabel(c)).toBe("Add a bio so patients know you");
    expect(bioNote(c)).toBe("This bio is shown on your clinic website.");
  });

  it("bio of 59 characters is short, 60 is good", () => {
    expect(practitionerCompleteness({ ...full, bio: "a".repeat(59) }).hasGoodBio).toBe(false);
    expect(practitionerCompleteness({ ...full, bio: "a".repeat(60) }).hasGoodBio).toBe(true);
    const short = practitionerCompleteness({ ...full, bio: "a".repeat(59) });
    expect(short.missing.find((m) => m.key === "bio")?.label).toContain("59 of 60");
  });

  it("counts whitespace-padded bios by their collapsed length", () => {
    expect(bioLength("  a   b \n c ")).toBe(5);
    expect(practitionerCompleteness({ ...full, bio: " ".repeat(100) }).hasGoodBio).toBe(false);
  });

  it("scores the clinic", () => {
    expect(clinicCompleteness({}).percent).toBe(0);
    const c = clinicCompleteness({ clinicName: "C", address: "A", phone: "1", heroPhotoUrl: "h", aboutText: "t", hasWorkingHours: true });
    expect(c.percent).toBe(100);
  });

  it("picks the doctors that need work, never in a single-doctor clinic or for inactive doctors", () => {
    const a = { ...full, id: "a" };
    const b = { id: "b", display_name: "B", is_active: true };
    const c = { id: "c", display_name: "C", is_active: false };
    expect(doctorsNeedingProfileWork([a, b, c]).map((p) => p.id)).toEqual(["b"]);
    expect(doctorsNeedingProfileWork([b])).toEqual([]);
    expect(doctorsNeedingProfileWork([a, { ...a, id: "a2" }])).toEqual([]);
  });

  it("handles 9+ doctors and long names", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `d${i}`, display_name: "N".repeat(200), is_active: true }));
    expect(doctorsNeedingProfileWork(many)).toHaveLength(12);
  });

  describe("nudge dismissal", () => {
    beforeEach(() => window.localStorage.clear());
    it("is remembered per clinic", () => {
      expect(isProfileNudgeDismissed("c1")).toBe(false);
      dismissProfileNudge("c1");
      expect(isProfileNudgeDismissed("c1")).toBe(true);
      expect(isProfileNudgeDismissed("c2")).toBe(false);
    });
  });
});
