import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MyWebsite from "./MyWebsite";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { usePractitioners } from "@/hooks/usePractitioners";

const h = vi.hoisted(() => ({
  calls: [] as { table: string; method: string; args: unknown[] }[],
  uploads: [] as string[],
  toast: vi.fn(),
  settings: {} as Record<string, unknown>,
  uploadResult: Promise.resolve({ error: null as null | { message: string } }),
}));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast, useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useCustomPlan", () => ({
  useCustomPlan: () => ({ customPlan: null, requests: [], pendingRequest: null, latestDecided: null, loading: false, refetch: () => {} }),
}));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "clinic-1", full_name: "Anita Sharma", specialization: "Dermatologist", city: "Pune", slug: "anita", experience_years: 9 };
  return { useProfile: () => ({ profile, loading: false, isStaff: false, can: () => true }) };
});
vi.mock("@/hooks/useFeatureAccess", () => ({ useFeatureAccess: vi.fn() }));
vi.mock("@/hooks/usePractitioners", () => ({ usePractitioners: vi.fn() }));
vi.mock("@/hooks/usePlanAccess", () => ({
  usePlanAccess: () => ({ isPremium: false, appointmentsCap: 100, appointmentsUsed: 0, nearCap: false, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string, resolved: any): any => {
    const record = (method: string) => (...args: unknown[]) => { h.calls.push({ table, method, args }); return chain(table, resolved); };
    return Object.assign(Promise.resolve(resolved), {
      select: record("select"), eq: record("eq"), order: record("order"),
      update: record("update"), insert: record("insert"), delete: record("delete"),
      single: () => Promise.resolve(resolved),
    });
  };
  return {
    supabase: {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "clinic-1" } } }) },
      from: vi.fn((table: string) =>
        table === "website_settings"
          ? chain(table, { data: { id: "ws-1", doctor_id: "clinic-1", ...h.settings }, error: null })
          : chain(table, { data: [], error: null })),
      storage: {
        from: () => ({
          upload: vi.fn((path: string) => { h.uploads.push(path); return h.uploadResult; }),
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x.supabase.co/${path}` } }),
        }),
      },
      rpc: vi.fn(async () => ({ data: null, error: null })),
      functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    },
  };
});

beforeEach(() => {
  h.calls.length = 0;
  h.uploads.length = 0;
  h.toast.mockClear();
  h.settings = {
    hero_headline_line1: "Trusted Care for", hero_headline_line2: "You & Your Family", hero_description: "",
    hero_primary_button_label: "Book Appointment", hero_secondary_button_label: "Call Now", hero_hours_label: "",
  };
  h.uploadResult = Promise.resolve({ error: null });
  vi.mocked(usePractitioners).mockReturnValue({ primary: null, isMulti: false } as any);
  vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => false, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
});

const openAccordion = async (name: RegExp | string) => fireEvent.click(await screen.findByRole("button", { name }));
const savedPayload = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
  await waitFor(() => expect(h.calls.some((c) => c.table === "website_settings" && c.method === "update")).toBe(true));
  return h.calls.filter((c) => c.table === "website_settings" && c.method === "update").map((c) => c.args[0] as Record<string, unknown>).pop()!;
};
const photo = (type = "image/png", size = 10) => new File([new Uint8Array(size)], "me.png", { type });
const renderHero = async () => {
  render(<MemoryRouter><MyWebsite /></MemoryRouter>);
  await openAccordion("Hero Banner");
};

describe("My Website hero: automatic text is shown in the boxes", () => {
  it("fills the boxes with what the site shows and saves it back as automatic", async () => {
    await renderHero();
    expect(await screen.findByDisplayValue("Dr. Anita Sharma")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Dermatologist in Pune. Book a clinic visit online in under a minute, no phone call needed.")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Book appointment")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Call")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Today")).toBeInTheDocument();
    const p = await savedPayload();
    expect(p).toMatchObject({
      hero_headline_line1: "", hero_headline_line2: "", hero_description: "", hero_primary_button_label: "",
      hero_secondary_button_label: "", hero_hours_label: "",
    });
  });

  it("stores wording the doctor changed and Reset to automatic brings the text back", async () => {
    await renderHero();
    fireEvent.change(await screen.findByDisplayValue("Book appointment"), { target: { value: "Book a visit" } });
    expect((await savedPayload()).hero_primary_button_label).toBe("Book a visit");
    fireEvent.click(screen.getByRole("button", { name: /reset to automatic/i }));
    expect(await screen.findByDisplayValue("Book appointment")).toBeInTheDocument();
  });
});

describe("My Website hero photo upload", () => {
  it("shows a loading state, blocks a second upload and confirms success", async () => {
    let finish!: (v: { error: null }) => void;
    h.uploadResult = new Promise((r) => { finish = r; });
    await renderHero();
    const input = (await screen.findByLabelText(/upload photo|change photo/i)) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [photo()] } });
    expect(await screen.findByText(/uploading, please wait/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/uploading/i)).toBeDisabled();
    fireEvent.change(input, { target: { files: [photo()] } });
    expect(h.uploads).toHaveLength(1);
    await act(async () => { finish({ error: null }); });
    expect(await screen.findByText(/uploaded\. click save/i)).toBeInTheDocument();
  });

  it("shows the error and retries the same file", async () => {
    h.uploadResult = Promise.resolve({ error: { message: "Network lost" } });
    await renderHero();
    fireEvent.change(await screen.findByLabelText(/upload photo|change photo/i), { target: { files: [photo()] } });
    expect(await screen.findByText(/network lost/i)).toBeInTheDocument();
    h.uploadResult = Promise.resolve({ error: null });
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText(/uploaded\. click save/i)).toBeInTheDocument();
    expect(h.uploads).toHaveLength(2);
  });

  it("refuses a non-image or oversize file before uploading", async () => {
    await renderHero();
    const input = await screen.findByLabelText(/upload photo|change photo/i);
    fireEvent.change(input, { target: { files: [photo("application/pdf")] } });
    expect(await screen.findByText(/choose an image/i)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [photo("image/png", 6 * 1024 * 1024)] } });
    expect(await screen.findByText(/over 5 MB/i)).toBeInTheDocument();
    expect(h.uploads).toHaveLength(0);
  });
});

describe("My Website quick stats", () => {
  it("adds blank stats (never a made-up number), reorders and explains what shows", async () => {
    render(<MemoryRouter><MyWebsite /></MemoryRouter>);
    await openAccordion(/Quick Stats/);
    expect((await screen.findAllByText(/placeholder text, type your own number/i)).length).toBeGreaterThan(0);
    expect(screen.getByText(/shown as "9 yrs" experience/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /add quick stat/i }));
    expect(await screen.findByText("Stat #5")).toBeInTheDocument();
    // The default Success Rate stat is on but blank (no made-up figure), plus the stat just added.
    expect(screen.getAllByText(/hidden: add a value/i)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /move stat 1 down/i }));
    expect((screen.getAllByPlaceholderText("e.g. Patients Treated")[0] as HTMLInputElement).value).toBe("Years Experience");
  });
});
