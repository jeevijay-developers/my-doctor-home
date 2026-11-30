// Public, read-only: lets the frontend show a "TEST MODE" badge (or hide Pay)
// without first creating an order. No gateway is connected: the answer is
// {"mode":"mock"} when the edge secret PAYMENT_MODE=mock is set, otherwise
// {"mode":"unavailable"}. See _shared/paymentMode.ts.
import { currentPaymentMode, beginPaymentRequest, corsHeaders, json } from "../_shared/paymentMode.ts";

Deno.serve((req) => {
  const preflight = beginPaymentRequest(req);
  if (preflight) return preflight;
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "Method not allowed" });

  return new Response(JSON.stringify({ mode: currentPaymentMode() }), {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=60, s-maxage=300",
    },
  });
});
