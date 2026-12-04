// Vercel Edge entry for pages that need NO database (marketing pages, static pages).
// Unlike api/seo.ts this is NOT pinned to syd1: it only fetches the built index.html template, and
// from Sydney that fetch crossed regions (0.7-1.6s cold). See src/lib/seo/handleSeoRequest.ts.
import { handleSeoRequest } from "../src/lib/seo/handleSeoRequest";

export const config = { runtime: "edge" };

export default function handler(req: Request): Promise<Response> {
  return handleSeoRequest(req, {});
}
