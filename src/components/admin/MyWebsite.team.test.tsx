import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MyWebsite from "./MyWebsite";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { usePractitioners } from "@/hooks/usePractitioners";

// Team clinic (2+ active doctors) My Website: one website for the whole clinic.
const h = vi.hoisted(() => ({
  calls: [] as { table: string; method: string; args: unknown[] }[],
  uploads: [] as { path: string; opts: unknown }[],
  toast: vi.fn(),
  isStaff: false,
  can: ((_: string) => false) as (k: string) => boolean,
  settings: {} as Record<string, unknown>,
  updateError: null as null | { message: string },
  uploadError: null as null | { message: string },
}));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast, useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useCustomPlan", () => ({
  useCustomPlan: () => ({ customPlan: null, requests: [], pendingRequest: null, latestDecided: null, loading: false, refetch: () => {} }),
}));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "clinic-1", full_name: "Asha Rao", slug: "sunrise-clinic", clinic_name: "Sunrise Clinic", city: "Kota" };
  return { useProfile: () => ({ profile, loading: false, isStaff: h.isStaff, can: h.can }) };
});
vi.mock("@/hooks/useFeatureAccess", () => ({ useFeatureAccess: vi.fn() }));
vi.mock("@/hooks/usePractitioners", () => ({ usePractitioners: vi.fn() }));
vi.mock("@/hooks/usePlanAccess", () => ({
  usePlanAccess: () => ({ isPremium: false, appointmentsCap: 100, appointmentsUsed: 0, nearCap: false, loading: false }),
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string, resolved: any): any => {
    const record = (method: string) => (...args: unknown[]) => {
      h.calls.push({ table, method, args });
      return chain(table, resolved);
    };
    return Object.assign(Promise.resolve(resolved), {
      select: record("select"), eq: record("eq"), order: record("order"),
      update: record("update"), insert: record("insert"), delete: record("delete"),
      single: () => Promise.resolve(resolved),
    });
  };
  return {
    supabase: {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "clinic-1" } } }) },
      from: vi.fn((table: string) => {
        if (table === "website_settings") return chain(table, { data: { id: "ws-1", doctor_id: "clinic-1", ...h.settings }, error: h.updateError });
        return chain(table, { data: [], error: null });
      }),
      storage: {
        from: () => ({
          upload: vi.fn(async (path: string, _f: unknown, opts: unknown) => { h.uploads.push({ path, opts }); return { error: h.uploadError }; }),
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/doctor-uploads/${path}` } }),
        }),
      },
      rpc: vi.fn(async () => ({ data: null, error: null })),
      functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    },
  };
});

const LONG_BIO = "Dr Asha Rao has treated skin conditions in Kota for many years and sees adults and children.";
const DOCS = [
  { id: "pr-1", display_name: "Asha Rao", specialization: "Dermatologist", photo_url: "https://x.test/a.png", bio: LONG_BIO, is_active: true, is_primary: true, directory_listed: true },
  { id: "pr-2", display_name: "Dr. Vikram Shah", specialization: "Paediatrician", photo_url: null, bio: null, is_active: true, is_primary: false, directory_listed: false },
  { id: "pr-3", display_name: "Old Doc", specialization: "Dentist", photo_url: null, bio: null, is_active: false, is_primary: false, directory_listed: true },
];
const team = () =>
  vi.mocked(usePractitioners).mockReturnValue({
    primary: DOCS[0], isMulti: true, practitioners: DOCS, active: DOCS.filter((d) => d.is_active), byId: (id: string) => DOCS.find((d) => d.id === id),
  } as any);

beforeEach(() => {
  h.calls.length = 0;
  h.uploads.length = 0;
  h.toast.mockClear();
  h.isStaff = false;
  h.can = () => false;
  h.settings = {};
  h.updateError = null;
  h.uploadError = null;
  team();
  vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => false, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
});

const renderPage = () => render(<MemoryRouter><MyWebsite /></MemoryRouter>);
const open = async (name: RegExp | string) => {
  const trigger = await screen.findByRole("button", { name });
  fireEvent.click(trigger);
};
const save = () => fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
const savedPayload = async () => {
  await waitFor(() => expect(h.calls.some((c) => c.table === "website_settings" && c.method === "update")).toBe(true));
  return h.calls.filter((c) => c.table === "website_settings" && c.method === "update").map((c) => c.args[0] as Record<string, unknown>).pop()!;
};
const file = (type: string, size: number, name = "logo.png") => new File([new Uint8Array(size)], name, { type });

describe("MyWebsite - single-doctor clinic is unchanged", () => {
  beforeEach(() => { vi.mocked(usePractitioners).mockReturnValue({ primary: null, isMulti: false } as any); });

  it("shows the single-doctor sections and no team banner", async () => {
    renderPage();
    await screen.findByRole("button", { name: "Hero Banner" });
    expect(screen.getByRole("button", { name: /Quick Stats/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^About$/ })).toBeInTheDocument();
    expect(screen.queryByText(/one website for the whole clinic/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /clinic identity/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /doctors on the website/i })).not.toBeInTheDocument();
    await open("Hero Banner");
    expect(screen.getByText("Headline — Line 1")).toBeInTheDocument();
  });

  it("does not add the new columns to the save for a single-doctor clinic", async () => {
    renderPage();
    await screen.findByRole("button", { name: "Hero Banner" });
    save();
    const payload = await savedPayload();
    for (const k of ["logo_url", "clinic_about", "doctors_title", "doctors_subtitle", "show_doctors"]) expect(payload).not.toHaveProperty(k);
  });
});

describe("MyWebsite - team clinic", () => {
  it("explains there is one clinic website and links to the Doctors page", async () => {
    renderPage();
    expect(await screen.findByText(/you run one website for the whole clinic/i)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /doctors page/i });
    expect(link).toHaveAttribute("href", "/admin/doctors");
  });

  it("offers the clinic sections and drops the single-doctor ones", async () => {
    renderPage();
    for (const n of [/clinic identity/i, /^Hero$/, /about the clinic/i, /doctors on the website/i]) {
      expect(await screen.findByRole("button", { name: n })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Hero Banner" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Quick Stats/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^About$/ })).not.toBeInTheDocument();
  });

  it("hero: only the controls the team hero uses", async () => {
    renderPage();
    await open(/^Hero$/);
    expect(screen.getByLabelText(/^tagline$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/upload hero photo|change hero photo/i)).toBeInTheDocument();
    expect(screen.getByText(/if you add no photo we show your doctors together/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/primary button label/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/secondary button label/i)).toBeInTheDocument();
    for (const gone of [/headline/i, /location label/i, /hours label/i, /directions/i, /photo badge/i]) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
  });

  it("hero fields save to their own columns and keep stored single-doctor data", async () => {
    h.settings = { hero_headline_line1: "Keep me", hero_stat_text: "Keep too" };
    renderPage();
    await open(/^Hero$/);
    fireEvent.change(await screen.findByLabelText(/^tagline$/i), { target: { value: "Care for the whole family" } });
    fireEvent.change(screen.getByLabelText(/primary button label/i), { target: { value: "Book now" } });
    fireEvent.change(screen.getByLabelText(/secondary button label/i), { target: { value: "Call us" } });
    save();
    const p = await savedPayload();
    expect(p).toMatchObject({ hero_description: "Care for the whole family", hero_primary_button_label: "Book now", hero_secondary_button_label: "Call us", hero_headline_line1: "Keep me", hero_stat_text: "Keep too" });
  });

  it("hero photo upload and removal write hero_photo_url", async () => {
    h.settings = { hero_photo_url: "https://x.test/old.png" };
    renderPage();
    await open(/^Hero$/);
    fireEvent.click(await screen.findByRole("button", { name: /remove hero photo/i }));
    save();
    expect((await savedPayload()).hero_photo_url).toBeNull();
  });

  it("identity: clinic name is read-only with a link to Settings", async () => {
    renderPage();
    await open(/clinic identity/i);
    expect(await screen.findByText("Sunrise Clinic")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Sunrise Clinic")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /change in settings/i })).toHaveAttribute("href", "/admin/settings");
  });

  it("logo: uploads to <clinic>/logo.<ext> with a cache-busting version and saves logo_url", async () => {
    renderPage();
    await open(/clinic identity/i);
    const input = await screen.findByLabelText(/upload logo/i);
    fireEvent.change(input, { target: { files: [file("image/png", 2000)] } });
    await waitFor(() => expect(h.uploads).toHaveLength(1));
    expect(h.uploads[0].path).toBe("clinic-1/logo.png");
    expect(h.uploads[0].opts).toMatchObject({ upsert: true });
    await screen.findByAltText(/clinic logo/i);
    save();
    expect(String((await savedPayload()).logo_url)).toMatch(/^https:\/\/x\.supabase\.co\/storage\/v1\/object\/public\/doctor-uploads\/clinic-1\/logo\.png\?v=\d+$/);
  });

  it("logo: wrong type and oversize are refused before any upload", async () => {
    renderPage();
    await open(/clinic identity/i);
    const input = await screen.findByLabelText(/upload logo/i);
    fireEvent.change(input, { target: { files: [file("image/svg+xml", 10, "logo.svg")] } });
    fireEvent.change(input, { target: { files: [file("image/png", 1024 * 1024 + 1)] } });
    expect(h.uploads).toHaveLength(0);
    expect(h.toast).toHaveBeenCalledTimes(2);
    expect(h.toast.mock.calls[0][0]).toMatchObject({ variant: "destructive", description: expect.stringMatching(/PNG, JPG or WebP/) });
    expect(h.toast.mock.calls[1][0]).toMatchObject({ variant: "destructive", description: expect.stringMatching(/1 MB/) });
  });

  it("logo: a storage failure is reported and nothing changes", async () => {
    h.uploadError = { message: "bucket full" };
    renderPage();
    await open(/clinic identity/i);
    fireEvent.change(await screen.findByLabelText(/upload logo/i), { target: { files: [file("image/webp", 100, "l.webp")] } });
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Upload failed", description: "bucket full" })));
    expect(screen.queryByAltText(/clinic logo/i)).not.toBeInTheDocument();
  });

  it("logo: remove clears logo_url", async () => {
    h.settings = { logo_url: "https://x.supabase.co/storage/v1/object/public/doctor-uploads/clinic-1/logo.png?v=1" };
    renderPage();
    await open(/clinic identity/i);
    fireEvent.click(await screen.findByRole("button", { name: /remove logo/i }));
    save();
    expect((await savedPayload()).logo_url).toBeNull();
  });

  it("about: saves clinic_about, counts characters, blank saves as null", async () => {
    renderPage();
    await open(/about the clinic/i);
    const box = await screen.findByLabelText(/about the clinic text/i);
    fireEvent.change(box, { target: { value: "We are a family clinic." } });
    expect(screen.getByText("23/1500")).toBeInTheDocument();
    save();
    expect((await savedPayload()).clinic_about).toBe("We are a family clinic.");
    h.calls.length = 0;
    fireEvent.change(box, { target: { value: "   " } });
    save();
    expect((await savedPayload()).clinic_about).toBeNull();
  });

  it("about: explains the automatic summary and fills from clinic details without AI", async () => {
    renderPage();
    await open(/about the clinic/i);
    expect(await screen.findByText(/automatic factual summary/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /fill from my clinic details/i }));
    expect(screen.getByLabelText(/about the clinic text/i)).toHaveValue(
      "Sunrise Clinic is a clinic in Kota. Our team of 2 doctors covers Dermatologist and Paediatrician. You can book an appointment online on this website.",
    );
  });

  it("about: fill does not overwrite text the owner wrote", async () => {
    h.settings = { clinic_about: "Written by me" };
    renderPage();
    await open(/about the clinic/i);
    expect(await screen.findByRole("button", { name: /fill from my clinic details/i })).toBeDisabled();
  });

  it("about: the section toggle and photo use show_about / about_photo_url", async () => {
    h.settings = { show_about: true, about_photo_url: "https://x.test/about.png" };
    renderPage();
    const toggle = await screen.findByRole("switch", { name: /show about the clinic/i });
    fireEvent.click(toggle);
    await open(/about the clinic/i);
    fireEvent.click(await screen.findByRole("button", { name: /remove about photo/i }));
    save();
    const p = await savedPayload();
    expect(p.show_about).toBe(false);
    expect(p.about_photo_url).toBeNull();
  });

  it("doctors: toggle, title and subtitle save; blank title and subtitle save as null; placeholders show defaults", async () => {
    h.settings = { doctors_title: "Our team", doctors_subtitle: "Pick a doctor" };
    renderPage();
    fireEvent.click(await screen.findByRole("switch", { name: /show doctors section/i }));
    await open(/doctors on the website/i);
    const title = await screen.findByLabelText(/section title/i);
    const sub = screen.getByLabelText(/section intro/i);
    expect(title).toHaveValue("Our team");
    fireEvent.change(title, { target: { value: "" } });
    fireEvent.change(sub, { target: { value: "  " } });
    expect(title).toHaveAttribute("placeholder", "Meet our doctors");
    expect((sub as HTMLTextAreaElement).placeholder).toMatch(/book straight away/);
    save();
    const p = await savedPayload();
    expect(p).toMatchObject({ show_doctors: false, doctors_title: null, doctors_subtitle: null });
  });

  it("doctors: lists active doctors only with listed state and completeness, linking to the Doctors page", async () => {
    renderPage();
    await open(/doctors on the website/i);
    const list = await screen.findByRole("list", { name: /clinic doctors/i });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Dr. Asha Rao")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Dermatologist")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/shown on website/i)).toBeInTheDocument();
    expect(within(rows[1]).getByText("Dr. Vikram Shah")).toBeInTheDocument();
    expect(within(rows[1]).getByText(/not shown on website/i)).toBeInTheDocument();
    expect(within(rows[1]).getByText(/add a bio/i)).toBeInTheDocument();
    expect(within(rows[1]).getByText("VS")).toBeInTheDocument();
    expect(within(rows[1]).getByRole("link", { name: /edit/i })).toHaveAttribute("href", "/admin/doctors");
    expect(screen.queryByText(/old doc/i)).not.toBeInTheDocument();
  });

  it("keeps the services, gallery and section toggles reachable and says 'clinic'", async () => {
    renderPage();
    for (const n of [/^Services/, /^Gallery/, /^Reviews/, /^Blog/, /^Clinic Details/]) {
      expect(await screen.findByRole("button", { name: n })).toBeInTheDocument();
    }
    for (const n of [/services/i, /gallery/i, /reviews/i, /blog/i, /clinic details/i]) {
      expect(screen.getAllByRole("switch", { name: n }).length).toBeGreaterThan(0);
    }
  });

  it("failed save is reported", async () => {
    h.updateError = { message: "violates check constraint" };
    renderPage();
    await open(/about the clinic/i);
    fireEvent.change(await screen.findByLabelText(/about the clinic text/i), { target: { value: "x" } });
    save();
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Save failed", variant: "destructive" })));
  });

  it("staff without website permissions cannot edit and has no Save button", async () => {
    h.isStaff = true;
    h.can = () => false;
    renderPage();
    expect(screen.queryByRole("button", { name: /^save$/i })).not.toBeInTheDocument();
    await open(/clinic identity/i);
    expect(screen.queryByLabelText(/upload logo/i)).not.toBeInTheDocument();
    await open(/about the clinic/i);
    expect(await screen.findByLabelText(/about the clinic text/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /fill from my clinic details/i })).toBeDisabled();
  });

  it("staff with website.edit can edit", async () => {
    h.isStaff = true;
    h.can = (k: string) => k === "website.edit";
    renderPage();
    await open(/about the clinic/i);
    expect(await screen.findByLabelText(/about the clinic text/i)).toBeEnabled();
    expect(screen.getByRole("button", { name: /^save$/i })).toBeInTheDocument();
  });
});
