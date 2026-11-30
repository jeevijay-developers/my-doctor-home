import { describe, expect, it } from "vitest";
import * as clinicTeam from "./clinicTeam";
import { activeTeam, distinctSpecialties, isMultiDoctorClinic, listedTeam, MULTI_DOCTOR_MIN_ACTIVE } from "./clinicTeam";

describe("clinicTeam: the one definition of a multi-doctor clinic", () => {
  it("2+ ACTIVE doctors make a team clinic; one, none or undefined do not", () => {
    const a = { slug: "a" }, b = { slug: "b" };
    expect(isMultiDoctorClinic([a, b])).toBe(true);
    expect(isMultiDoctorClinic([a])).toBe(false);
    expect(isMultiDoctorClinic([])).toBe(false);
    expect(isMultiDoctorClinic(undefined)).toBe(false);
    expect(isMultiDoctorClinic(null)).toBe(false);
  });
  it("a deactivated doctor falls back to the single layout", () => {
    expect(isMultiDoctorClinic([{ slug: "a" }, { slug: "b", is_active: false }])).toBe(false);
  });
  it("an unlisted doctor still counts toward the team but is not in listedTeam (not shown on the clinic site)", () => {
    const list = [{ slug: "a" }, { slug: "b", directory_listed: false }];
    expect(isMultiDoctorClinic(list)).toBe(true);
    expect(listedTeam(list).map((p) => p.slug)).toEqual(["a"]);
    expect(activeTeam(list)).toHaveLength(2);
  });
  it("ignores rows without a slug and non-array input", () => {
    expect(isMultiDoctorClinic([{ slug: "a" }, { slug: "" }])).toBe(false);
    expect(activeTeam("oops" as never)).toEqual([]);
  });
});

describe("no per-doctor pages", () => {
  it("the 2-doctor threshold stays 2 and the thin-bio / per-doctor indexing rules are gone", () => {
    expect(MULTI_DOCTOR_MIN_ACTIVE).toBe(2);
    expect(clinicTeam).not.toHaveProperty("MIN_INDEXABLE_BIO_CHARS");
    expect(clinicTeam).not.toHaveProperty("hasIndexableBio");
    expect(clinicTeam).not.toHaveProperty("isPractitionerIndexable");
  });
});

describe("distinctSpecialties", () => {
  it("is case-insensitive, most common first, then doctor order; skips blanks and inactive doctors", () => {
    expect(distinctSpecialties([
      { slug: "1", specialization: "ENT" }, { slug: "2", specialization: "dentist" }, { slug: "3", specialization: "Dentist" },
      { slug: "4", specialization: "  " }, { slug: "5", specialization: "Skin", is_active: false },
    ])).toEqual(["dentist", "ENT"]);
  });
});
