import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { EMBEDDED_PAGE_ID, takeEmbeddedDoctorPage } from "./prefetch";

const put = (json: string) => {
  const s = document.createElement("script");
  s.id = EMBEDDED_PAGE_ID;
  s.type = "application/json";
  s.textContent = json;
  document.head.appendChild(s);
};

afterEach(() => document.getElementById(EMBEDDED_PAGE_ID)?.remove());

describe("takeEmbeddedDoctorPage", () => {
  it("reads the page data once, for its own slug", () => {
    put(JSON.stringify({ profile: { id: "d1", slug: "dr-a" }, services: [{ id: "s" }], flags: [{ feature_key: "blog", effective_enabled: true }] }));
    const first = takeEmbeddedDoctorPage("dr-a");
    expect(first?.profile).toMatchObject({ id: "d1" });
    expect(first?.flags).toEqual({ blog: true });
    expect(takeEmbeddedDoctorPage("dr-a")).toBeNull();
  });

  it("ignores another doctor's data, bad JSON and a missing tag", () => {
    put(JSON.stringify({ profile: { id: "d1", slug: "dr-a" } }));
    expect(takeEmbeddedDoctorPage("dr-b")).toBeNull();
    put("{not json");
    expect(takeEmbeddedDoctorPage("dr-a")).toBeNull();
    expect(takeEmbeddedDoctorPage("dr-a")).toBeNull();
  });
});
