// Public, read-only: lets the frontend show a "TEST MODE" badge (or hide Pay)
// without first creating an order. The answer is {"mode":"easebuzz"} (real gateway),
// {"mode":"mock"} (test payments) or {"mode":"unavailable"}; for Easebuzz it also says
// whether it runs on test keys (gateway_env "test" | "prod"). See _shared/paymentMode.ts.
import { currentPaymentMode, beginPaymentRequest, corsHeaders, json } from "../_shared/paymentMode.ts";
import { easebuzzConfig } from "../_shared/easebuzz.ts";

Deno.serve((req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "Method not allowed" });

  const mode = currentPaymentMode();
  const body = mode === "easebuzz" ? { mode, gateway_env: easebuzzConfig()?.env ?? "test" } : { mode };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=60, s-maxage=300",
    },
  });
});
