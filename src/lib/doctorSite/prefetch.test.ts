import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { adaptDoctorPage } from "./prefetch";

const page = {
  profile: { id: "d1", slug: "dr-one" },
  services: [{ id: "s1" }],
  packages: [],
  reviews: [{ id: "r1" }],
  gallery: [],
  settings: { doctor_id: "d1" },
  working_hours: [{ day_of_week: 1 }],
  premium: true,
  practitioners: [{ id: "p1" }],
  flags: [{ feature_key: "blog", effective_enabled: true }, { feature_key: "x", effective_enabled: "yes" }],
};

describe("adaptDoctorPage", () => {
  it("maps the single answer to the shape the page consumes", () => {
    const r = adaptDoctorPage(page)!;
    const [serv, pkg, rev, gal, set, wh, prem, pract] = r.bundle as any[];
    expect(r.profile).toMatchObject({ id: "d1" });
    expect(serv.data).toEqual([{ id: "s1" }]);
    expect(pkg.data).toEqual([]);
    expect(rev.data).toHaveLength(1);
    expect(gal.data).toEqual([]);
    expect(set.data).toEqual({ doctor_id: "d1" });
    expect(wh.data).toHaveLength(1);
    expect(prem.data).toBe(true);
    expect(pract).toEqual({ list: [{ id: "p1" }], error: null });
  });

  it("keeps flag strictness: only a real true enables", () => {
    expect(adaptDoctorPage(page)!.flags).toEqual({ blog: true, x: false });
  });

  it("treats missing settings as null and non-true premium as false", () => {
    const r = adaptDoctorPage({ ...page, settings: null, premium: "true" })!;
    expect((r.bundle as any[])[4].data).toBeNull();
    expect((r.bundle as any[])[6].data).toBe(false);
  });

  it("rejects unusable answers so the caller falls back", () => {
    expect(adaptDoctorPage(null)).toBeNull();
    expect(adaptDoctorPage([])).toBeNull();
    expect(adaptDoctorPage({ profile: {} })).toBeNull();
  });
});
