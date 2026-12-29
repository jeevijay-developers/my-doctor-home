// Easebuzz surl / furl on the registered domain (pattern taken from Hostylia).
//
// When the checkout finishes outside our page (redirect flow), Easebuzz POSTs the payer's browser here.
// The posted form is NOT proof of payment. It is passed unread to `easebuzz-callback?src=browser`, which
// confirms the payment with Easebuzz itself, settles it (idempotent) and answers 303 to the page the
// payment started from (booking page or admin panel, our origins only). That redirect is relayed here.
// If the function cannot be reached in time, the payer gets a short page instead: the payment is still
// picked up by the webhook or by the page's own verification.
export const config = { runtime: "edge", regions: ["syd1"] };

/** The payer waits on a blank page while this runs. */
const FORWARD_TIMEOUT_MS = 20_000;

function page(title: string, message: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${title}</h1><p>${message}</p><p><a href="/">Back to Doctylia</a></p></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

const ALLOWED_REDIRECT = /^https:\/\/(www\.)?doctylia\.com\/|^http:\/\/localhost:(8080|5173)\//;

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return page("Payment", "Nothing to show here.", 405);
  }
  const base = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").trim();
  if (!base) return page("Payment processing", "Your payment is being confirmed. You will get a confirmation shortly.");
  const body = await req.text();
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/functions/v1/easebuzz-callback?src=browser`, {
      method: "POST",
      headers: { "Content-Type": req.headers.get("content-type") ?? "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location && ALLOWED_REDIRECT.test(location)) {
      return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
    }
    // The function's own result page (no stored return address).
    return new Response(await res.text(), {
      status: res.status,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch {
    return page("Payment processing", "Your payment is being confirmed. If money was taken, your booking or plan is updated automatically; you will get a confirmation shortly.");
  }
}
