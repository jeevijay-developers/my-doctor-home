// Opens Easebuzz's checkout (its own iframe/popup over our page) for an order the server created.
// The browser's result is only a hint: the server confirms every payment with Easebuzz itself
// (verify-payment / verify-plan-upgrade-payment, and the easebuzz-callback webhook), so nothing
// here can mark a payment paid. The script is loaded on demand, only when someone pays.

/** What create-payment-order / create-plan-upgrade-order return as `checkout`. */
export type EasebuzzCheckoutData = {
  provider: "easebuzz";
  /** Easebuzz merchant key (public). The salt never leaves the server. */
  key: string;
  env: "test" | "prod";
  access_key: string;
  /** Easebuzz hosted payment page for this order: used when the checkout script cannot load. */
  pay_url?: string;
};

export type GatewayCheckoutResponse = {
  razorpay_order_id: string;
  /** Easebuzz easepayid (empty when the checkout did not say). */
  razorpay_payment_id: string;
  razorpay_signature: string;
};

export type EasebuzzOutcome =
  | { ok: true; response: GatewayCheckoutResponse }
  | { ok: false; cancelled: boolean; message: string };

const SCRIPT_URL = "https://ebz-static.s3.ap-south-1.amazonaws.com/easecheckout/v2.0.0/easebuzz-checkout-v2.min.js";

type EasebuzzCheckoutCtor = new (key: string, env: string) => {
  initiatePayment: (options: { access_key: string; onResponse: (r: Record<string, unknown>) => void; theme?: string }) => void;
};

/** A stalled download must not hold the payer: after this the hosted payment page is used (Hostylia). */
const SCRIPT_TIMEOUT_MS = 8_000;

/** A cancel/failure may be followed by a paid attempt in the same window, never the other way round. */
const LATE_SUCCESS_GRACE_MS = 1_500;

let loading: Promise<EasebuzzCheckoutCtor> | null = null;

export function isEasebuzzCheckout(c: unknown): c is EasebuzzCheckoutData {
  const x = c as Partial<EasebuzzCheckoutData> | null;
  return !!x && x.provider === "easebuzz" && typeof x.key === "string" && typeof x.access_key === "string" && (x.env === "test" || x.env === "prod");
}

function loadEasebuzz(): Promise<EasebuzzCheckoutCtor> {
  const existing = (window as unknown as { EasebuzzCheckout?: EasebuzzCheckoutCtor }).EasebuzzCheckout;
  if (existing) return Promise.resolve(existing);
  if (loading) return loading;
  loading = new Promise<EasebuzzCheckoutCtor>((resolve, reject) => {
    const s = document.createElement("script");
    const timer = window.setTimeout(() => {
      s.remove();
      reject(new Error("Easebuzz checkout took too long to load"));
    }, SCRIPT_TIMEOUT_MS);
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = () => {
      window.clearTimeout(timer);
      const ctor = (window as unknown as { EasebuzzCheckout?: EasebuzzCheckoutCtor }).EasebuzzCheckout;
      if (ctor) resolve(ctor);
      else reject(new Error("Easebuzz checkout did not load"));
    };
    s.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("Easebuzz checkout could not be loaded"));
    };
    document.head.appendChild(s);
  }).catch((e) => {
    loading = null; // allow a retry
    throw e;
  });
  return loading;
}

const CANCELLED = new Set(["usercancelled", "usercanceled", "cancelled", "canceled", "dropped"]);

/** Easebuzz hosted page, only on Easebuzz's own hosts. */
function safePayUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && /(^|\.)easebuzz\.in$/.test(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Leaves for the hosted page; the promise never settles because the page navigates away. */
function goToHostedPage(url: string): Promise<EasebuzzOutcome> {
  window.location.assign(url);
  return new Promise<EasebuzzOutcome>(() => {});
}

/**
 * Shows the Easebuzz checkout and resolves once the patient/doctor finishes or closes it. Never throws.
 * ok:true means "go and verify with the server" (also for unclear results: the server decides);
 * ok:false only for a clear cancel, or when the checkout could not be opened at all.
 */
export async function openEasebuzzCheckout(orderId: string, checkout: EasebuzzCheckoutData, theme = "#1d3fbb"): Promise<EasebuzzOutcome> {
  const payUrl = safePayUrl(checkout.pay_url);
  let Ctor: EasebuzzCheckoutCtor;
  try {
    Ctor = await loadEasebuzz();
  } catch {
    // Script blocked or too slow: the hosted page returns through surl/furl to this page (ebz_* params).
    if (payUrl) return goToHostedPage(payUrl);
    return { ok: false, cancelled: false, message: "The payment window could not be opened. Please check your connection and try again." };
  }
  return new Promise<EasebuzzOutcome>((resolve) => {
    let settled = false;
    let pendingFailure: ReturnType<typeof setTimeout> | null = null;
    const settle = (o: EasebuzzOutcome) => {
      if (settled) return;
      settled = true;
      if (pendingFailure) clearTimeout(pendingFailure);
      resolve(o);
    };
    try {
      const ebz = new Ctor(checkout.key, checkout.env);
      ebz.initiatePayment({
        access_key: checkout.access_key,
        theme,
        onResponse: (r) => {
          if (settled) return;
          const status = String(r?.status ?? "").toLowerCase().replace(/[\s_-]/g, "");
          // { error: true, message } with no status: the checkout never opened.
          if (r?.error === true && !status) {
            if (payUrl) {
              settled = true;
              void goToHostedPage(payUrl);
              return;
            }
            settle({ ok: false, cancelled: false, message: "The payment window could not be opened. Please try again." });
            return;
          }
          if (CANCELLED.has(status)) {
            // Hold a cancel briefly: a paid attempt in the same window wins over it.
            if (!pendingFailure) {
              pendingFailure = setTimeout(
                () => settle({ ok: false, cancelled: true, message: "Payment cancelled. No money was taken." }),
                LATE_SUCCESS_GRACE_MS,
              );
            }
            return;
          }
          // Success, pending, failure or anything unclear: the server decides (never proof of payment).
          settle({
            ok: true,
            response: {
              razorpay_order_id: orderId,
              razorpay_payment_id: String(r?.easepayid ?? ""),
              razorpay_signature: String(r?.hash ?? ""),
            },
          });
        },
      });
    } catch {
      if (payUrl) {
        settled = true;
        void goToHostedPage(payUrl);
        return;
      }
      settle({ ok: false, cancelled: false, message: "The payment window could not be opened. Please try again." });
    }
  });
}

/** Removes the ?ebz_* return parameters (added by easebuzz-callback) from the address bar. */
export function readEasebuzzReturn(kind: "booking" | "plan"): { paymentId: string; orderId: string } | null {
  const params = new URLSearchParams(window.location.search);
  if (params.get("ebz_kind") !== kind) return null;
  const paymentId = params.get("ebz_payment") || "";
  const orderId = params.get("ebz_order") || "";
  params.delete("ebz_kind");
  params.delete("ebz_payment");
  params.delete("ebz_order");
  const qs = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId) || !/^DY[BP][A-Z0-9]{20}$/.test(orderId)) return null;
  return { paymentId, orderId };
}

/** Polls a verify function while Easebuzz reports the payment as still processing (HTTP 202). */
export async function verifyWithRetry<T extends { pending?: boolean } | null>(
  verify: () => Promise<{ data: T; error: unknown }>,
  attempts = 5,
  delayMs = 2500,
): Promise<{ data: T; error: unknown }> {
  let last = await verify();
  for (let i = 1; i < attempts && !last.error && last.data?.pending === true; i++) {
    await new Promise((r) => setTimeout(r, delayMs));
    last = await verify();
  }
  return last;
}
