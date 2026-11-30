import { afterEach, describe, expect, it, vi } from "vitest";
import { requestBlogBanner } from "./blogBanner";

const reply = (status: number, body: unknown) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response);

afterEach(() => vi.unstubAllGlobals());

describe("requestBlogBanner", () => {
  it("returns the banner url and sends only the article facts with the user's token", async () => {
    const fetchMock = reply(200, { url: "https://cdn.example/b.png" });
    vi.stubGlobal("fetch", fetchMock);
    const result = await requestBlogBanner({ title: "  Gum disease  ", category: "Dental", excerpt: "" }, "tok", "https://x.supabase.co");
    expect(result).toEqual({ ok: true, url: "https://cdn.example/b.png" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.supabase.co/functions/v1/ai-blog-banner");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ title: "Gum disease", category: "Dental" });
  });

  it("does not call the service without a title", async () => {
    const fetchMock = reply(200, { url: "u" });
    vi.stubGlobal("fetch", fetchMock);
    const result = await requestBlogBanner({ title: "   " }, "tok", "https://x");
    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells 'not available' (no image model) apart from other failures", async () => {
    vi.stubGlobal("fetch", reply(502, { error: "Banner generation is not available right now.", code: "IMAGE_UNAVAILABLE" }));
    expect(await requestBlogBanner({ title: "T" }, "tok", "https://x")).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("maps rate limits, plan and sign-in refusals", async () => {
    vi.stubGlobal("fetch", reply(429, { error: "Too many requests" }));
    expect(await requestBlogBanner({ title: "T" }, "tok", "https://x")).toMatchObject({ reason: "busy" });
    vi.stubGlobal("fetch", reply(403, { error: "AI banner images are not available on this plan" }));
    expect(await requestBlogBanner({ title: "T" }, "tok", "https://x")).toMatchObject({ reason: "forbidden" });
    vi.stubGlobal("fetch", reply(401, { error: "Not authenticated" }));
    expect(await requestBlogBanner({ title: "T" }, "tok", "https://x")).toMatchObject({ reason: "auth" });
  });

  it("never throws on a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const result = await requestBlogBanner({ title: "T" }, "tok", "https://x");
    expect(result).toMatchObject({ ok: false, reason: "failed" });
  });
});
