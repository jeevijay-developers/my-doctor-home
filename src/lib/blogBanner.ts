export type BannerInput = { title: string; category?: string; excerpt?: string };

export type BannerResult =
  | { ok: true; url: string }
  | { ok: false; reason: "unavailable" | "busy" | "forbidden" | "auth" | "failed"; message: string };

const TIMEOUT_MS = 60_000;

/** Asks the ai-blog-banner function for a cover image for this article. Never throws. */
export async function requestBlogBanner(input: BannerInput, accessToken: string | undefined, baseUrl = import.meta.env.VITE_SUPABASE_URL): Promise<BannerResult> {
  const title = input.title.trim();
  if (!title) return { ok: false, reason: "failed", message: "Add a title first so the banner can match it." };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}/functions/v1/ai-blog-banner`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ title, category: input.category || undefined, excerpt: input.excerpt || undefined }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && typeof data.url === "string" && data.url) return { ok: true, url: data.url };
    const message = typeof data.error === "string" && data.error ? data.error : "Banner generation failed. Please try again.";
    if (res.status === 401) return { ok: false, reason: "auth", message: "Please sign in again." };
    if (res.status === 403) return { ok: false, reason: "forbidden", message };
    if (res.status === 429) return { ok: false, reason: "busy", message };
    if (data.code === "IMAGE_UNAVAILABLE" || res.status === 502 || res.status === 504) return { ok: false, reason: "unavailable", message };
    return { ok: false, reason: "failed", message };
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === "AbortError";
    return { ok: false, reason: "failed", message: timedOut ? "Banner generation took too long. Please try again." : "Please check your connection and try again." };
  } finally {
    clearTimeout(timer);
  }
}
