import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import BlogPage from "./BlogPage";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/hooks/useCustomPlan", () => ({
  useCustomPlan: () => ({ customPlan: null, requests: [], pendingRequest: null, latestDecided: null, loading: false, refetch: () => {} }),
}));
vi.mock("./RichTextEditor", () => ({
  default: ({ value }: { value: string }) => <textarea aria-label="Content" value={value} readOnly />,
}));

vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doctor-1", full_name: "Dr. Test", specialization: "Cardiology" }, can: () => true }),
}));

vi.mock("@/hooks/useFeatureAccess", () => ({ useFeatureAccess: vi.fn() }));

// LockedFeatureCard (rendered when the feature is locked) nests
// UpgradeCheckoutDialog, which independently calls the real usePlanAccess —
// mock it too so that path doesn't hit supabase.rpc.
vi.mock("@/hooks/usePlanAccess", () => ({
  usePlanAccess: () => ({ isPremium: false, appointmentsCap: 100, appointmentsUsed: 0, nearCap: false, loading: false }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "real-doctor-jwt" } } }),
    },
    // Every query-builder call returns the same thenable, so any chain resolves to an empty page.
    from: vi.fn().mockImplementation(() => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "or", "order", "range", "maybeSingle"]) chain[m] = vi.fn().mockReturnValue(chain);
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: [], count: 0, error: null });
      return chain;
    }),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: { mode: "mock" }, error: null }),
    },
  },
}));

global.fetch = vi.fn().mockResolvedValue({
  ok: true,
  json: async () => ({ title: "T", excerpt: "E", content: "C", category: "General Health" }),
});

// A thenable Supabase query builder: every filter/order/range call returns the same chain,
// and awaiting it resolves to the given rows (list query and head-count queries alike).
// maybeSingle() resolves to the row picked by .eq("id", ...), as openEdit fetches the body that way.
const queryChain = (rows: unknown[]) => {
  const chain: Record<string, unknown> = {};
  let id: unknown;
  for (const m of ["select", "or", "order", "range"]) chain[m] = vi.fn().mockReturnValue(chain);
  chain.eq = vi.fn((col: string, v: unknown) => { if (col === "id") id = v; return chain; });
  chain.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: (rows as { id?: unknown }[]).find((r) => r.id === id) ?? null, error: null }));
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, count: rows.length, error: null });
  return chain;
};

describe("BlogPage - AI writer auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => true, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
  });

  it("sends the doctor's real session access_token as the bearer, not the anon key", async () => {
    render(
      <MemoryRouter>
        <BlogPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    fireEvent.change(screen.getByPlaceholderText(/top 10 tips/i), { target: { value: "Heart health" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(options.headers.Authorization).toBe("Bearer real-doctor-jwt");
  });

  it("converts AI Markdown into HTML before passing it to the editor", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        title: "T",
        excerpt: "E",
        content: "## Heading\n\n**bold**",
        category: "General Health",
      }),
    } as Response);

    render(
      <MemoryRouter>
        <BlogPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    fireEvent.change(screen.getByPlaceholderText(/top 10 tips/i), { target: { value: "Heart health" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Content")).toHaveValue("<h2>Heading</h2>\n<p><strong>bold</strong></p>\n");
    });
    expect(screen.getByLabelText("Content")).not.toHaveValue("## Heading\n\n**bold**");
  });
});

describe("BlogPage - AI Blog Writer gating", () => {
  it("shows LockedFeatureCard instead of the AI writer inputs for a Basic-tier doctor", async () => {
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => false, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
    render(
      <MemoryRouter>
        <BlogPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    expect(await screen.findByText(/generate patient-friendly health articles/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/top 10 tips/i)).not.toBeInTheDocument();
  });

  it("shows the real AI writer inputs for a Premium doctor", async () => {
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => true, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
    render(
      <MemoryRouter>
        <BlogPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    expect(await screen.findByPlaceholderText(/top 10 tips/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /upgrade to premium|request upgrade/i })).not.toBeInTheDocument();
  });
});

describe("BlogPage - health articles hub notice", () => {
  it("tells the doctor that published posts also appear on Doctylia's Health Articles page", async () => {
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => true, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
    render(
      <MemoryRouter>
        <BlogPage />
      </MemoryRouter>
    );
    expect(await screen.findByText(/also appear on Doctylia's Health Articles/i)).toBeInTheDocument();
  });
});

describe("BlogPage - ai_assisted is recorded on save", () => {
  const insert = vi.fn().mockResolvedValue({ error: null });

  beforeEach(() => {
    vi.clearAllMocks();
    insert.mockResolvedValue({ error: null });
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => true, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
    vi.mocked(supabase.from).mockReturnValue({
      ...queryChain([]),
      insert,
    } as never);
  });

  const openEditor = async () => {
    render(
      <MemoryRouter>
        <BlogPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
  };

  it("saves ai_assisted: true after a successful AI generation", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ title: "T", excerpt: "E", content: "## Heading", category: "General Health" }),
    } as Response);
    await openEditor();
    fireEvent.change(screen.getByPlaceholderText(/top 10 tips/i), { target: { value: "Heart health" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    await waitFor(() => expect(screen.getByLabelText("Content")).toHaveValue("<h2>Heading</h2>\n"));

    fireEvent.click(screen.getByRole("button", { name: /^publish$/i }));
    await waitFor(() => expect(insert).toHaveBeenCalled());
    expect(insert.mock.calls[0][0]).toMatchObject({ ai_assisted: true, doctor_id: "doctor-1" });
  });

  it("saves ai_assisted: false for a post written by hand", async () => {
    await openEditor();
    fireEvent.change(screen.getByPlaceholderText(/your article title/i), { target: { value: "Hand written" } });
    fireEvent.click(screen.getByRole("button", { name: /^publish$/i }));
    await waitFor(() => expect(insert).toHaveBeenCalled());
    expect(insert.mock.calls[0][0]).toMatchObject({ ai_assisted: false });
  });
});

describe("BlogPage - draft vs publish intent", () => {
  const insert = vi.fn();
  const update = vi.fn();
  const eqUpdate = vi.fn();
  const publishedPost = {
    id: "p1", title: "Live", excerpt: null, content: "<p>hello there</p>", category: null, featured_image_url: null,
    is_published: true, published_at: "2026-01-05T00:00:00.000Z", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  };

  const setup = (posts: unknown[]) => {
    vi.clearAllMocks();
    insert.mockResolvedValue({ error: null });
    eqUpdate.mockResolvedValue({ error: null });
    update.mockReturnValue({ eq: eqUpdate });
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => true, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
    vi.mocked(supabase.from).mockReturnValue({
      ...queryChain(posts),
      insert,
      update,
    } as never);
    render(<MemoryRouter><BlogPage /></MemoryRouter>);
  };

  it("a new post offers Save draft and Publish, and each does what it says", async () => {
    setup([]);
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    fireEvent.change(screen.getByPlaceholderText(/your article title/i), { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: /^save draft$/i }));
    await waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0][0]).toMatchObject({ is_published: false, published_at: null });
  });

  it("Publish publishes a new post and stamps published_at", async () => {
    setup([]);
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    fireEvent.change(screen.getByPlaceholderText(/your article title/i), { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: /^publish$/i }));
    await waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0][0].is_published).toBe(true);
    expect(insert.mock.calls[0][0].published_at).toEqual(expect.any(String));
  });

  it("editing a published post keeps it published with its original date", async () => {
    setup([publishedPost]);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));
    // The editor opens after the post body is fetched, so wait for it.
    fireEvent.click(await screen.findByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][0]).toMatchObject({ is_published: true, published_at: "2026-01-05T00:00:00.000Z" });
  });

  it("unpublishing is a separate, explicit action", async () => {
    setup([publishedPost]);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));
    fireEvent.click(await screen.findByRole("button", { name: /move to drafts/i }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][0]).toMatchObject({ is_published: false, published_at: null });
  });

  it("shows live word and character counts for the body", async () => {
    setup([publishedPost]);
    fireEvent.click(await screen.findByRole("button", { name: /edit/i }));
    expect(await screen.findByTestId("blog-stats")).toHaveTextContent(/2 words · 11 characters/);
  });
});

describe("BlogPage - AI banner image", () => {
  const draft = { ok: true, json: async () => ({ title: "Gum disease", excerpt: "E", content: "C", category: "Dental" }) } as Response;
  const banner = { ok: true, json: async () => ({ url: "https://cdn.example/banner.png" }) } as Response;
  const openEditor = async () => {
    render(<MemoryRouter><BlogPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => true, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
  });

  it("creates a banner automatically after an AI draft and shows it as the featured image", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(draft).mockResolvedValueOnce(banner);
    await openEditor();
    fireEvent.change(screen.getByPlaceholderText(/top 10 tips/i), { target: { value: "Gum disease" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));

    const img = await screen.findByAltText(/^Featured image/);
    expect(img).toHaveAttribute("src", "https://cdn.example/banner.png");
    const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls;
    expect(String(calls[1][0])).toContain("/functions/v1/ai-blog-banner");
    expect(JSON.parse(calls[1][1].body)).toMatchObject({ title: "Gum disease", category: "Dental" });
    expect(calls[1][1].headers.Authorization).toBe("Bearer real-doctor-jwt");
  });

  it("keeps the post and the default cover when the banner service is not available", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(draft).mockResolvedValueOnce(
      { ok: false, status: 502, json: async () => ({ error: "n/a", code: "IMAGE_UNAVAILABLE" }) } as Response,
    );
    await openEditor();
    fireEvent.change(screen.getByPlaceholderText(/top 10 tips/i), { target: { value: "Gum disease" } });
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));

    await waitFor(() => expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText(/no banner yet/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue("Gum disease")).toBeInTheDocument();
  });

  it("generates a banner on demand from the title, and not without one", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(banner);
    await openEditor();
    const button = screen.getByRole("button", { name: /create banner with ai/i });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/your article title/i), { target: { value: "Healthy gums" } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByAltText(/^Featured image/)).toHaveAttribute("src", "https://cdn.example/banner.png");
    expect(screen.getByRole("button", { name: /new banner with ai/i })).toBeInTheDocument();
  });

  it("offers no AI banner on a plan without the AI writer", async () => {
    vi.mocked(useFeatureAccess).mockReturnValue({ hasFeature: () => false, sourceOf: () => undefined, loading: false, rows: [], refetch: vi.fn() });
    render(<MemoryRouter><BlogPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /new blog post|new post/i }));
    expect(screen.queryByRole("button", { name: /banner with ai/i })).not.toBeInTheDocument();
  });
});
