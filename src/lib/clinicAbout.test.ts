import { describe, it, expect } from "vitest";
import { buildClinicAbout, CLINIC_ABOUT_MAX } from "./clinicAbout";

describe("buildClinicAbout", () => {
  it("names the clinic, city, team size, specialties and booking", () => {
    const t = buildClinicAbout({ clinicName: "Sunrise Clinic", city: "Kota", specialties: ["Dermatologist", "Paediatrician", "Dentist"], doctorCount: 3 });
    expect(t).toBe(
      "Sunrise Clinic is a clinic in Kota. Our team of 3 doctors covers Dermatologist, Paediatrician and Dentist. You can book an appointment online on this website.",
    );
  });
  it("omits the city when missing", () => {
    expect(buildClinicAbout({ clinicName: "Sunrise Clinic", specialties: ["Dentist"], doctorCount: 2 })).toBe(
      "Sunrise Clinic is a clinic. Our team of 2 doctors covers Dentist. You can book an appointment online on this website.",
    );
  });
  it("handles one specialty without a team count", () => {
    expect(buildClinicAbout({ clinicName: "A", city: "Pune", specialties: ["Dentist"], doctorCount: 1 })).toBe(
      "A is a clinic in Pune. Our doctors cover Dentist. You can book an appointment online on this website.",
    );
  });
  it("says the team size when no specialty is known", () => {
    expect(buildClinicAbout({ clinicName: "A", doctorCount: 4 })).toContain("Our team has 4 doctors.");
  });
  it("dedupes specialties, ignores blanks and caps at five", () => {
    const t = buildClinicAbout({ clinicName: "A", specialties: ["Dentist", "dentist", " ", null, "B", "C", "D", "E", "F"], doctorCount: 6 });
    expect(t).toContain("Dentist, B, C, D and E.");
    expect(t).not.toContain("and F");
  });
  it("without a name uses 'Our clinic'", () => {
    expect(buildClinicAbout({ city: "Kota", doctorCount: 2 })).toMatch(/^Our clinic is in Kota\./);
  });
  it("returns an empty string when nothing is known", () => {
    expect(buildClinicAbout({})).toBe("");
    expect(buildClinicAbout({ clinicName: "  ", specialties: [null] })).toBe("");
  });
  it("strips markup and stays within the limit, with no superlatives added", () => {
    const t = buildClinicAbout({ clinicName: "<b>Sun</b> Clinic", specialties: ["x".repeat(2000)] });
    expect(t).not.toContain("<");
    expect(t.length).toBeLessThanOrEqual(CLINIC_ABOUT_MAX);
    expect(buildClinicAbout({ clinicName: "A", city: "B", doctorCount: 2 })).not.toMatch(/best|leading|top|trusted|finest/i);
  });
});
