// Easebuzz payment gateway: request/response hashes, order creation, server-side verification
// and refunds. Field order and endpoints follow Easebuzz's official SDK
// (github.com/easebuzz/paywitheasebuzz-nodejs-lib, easebuzz-lib/utils.js) and were checked
// against the test server on 2026-12-28:
//  - initiateLink answers {"status":1,"data":"<access_key>"};
//  - transaction/v2/retrieve answers {"status":true,"msg":{...,"status":"success"|...,"hash"}} and
//    its hash is the REVERSE hash computed over the amount EXACTLY as Easebuzz returns it
//    ("10.0" for an order sent as "10.00"), so amounts are compared as numbers, never as text.
//
// Integration details (secret names, v2.1 retrieve, status words, signature checks, timeouts) follow
// Hostylia's Easebuzz integration, which runs in production on the same gateway.
//
// Secrets (Supabase edge secrets, never in the repo or the browser except the public key), same names as
// Hostylia; EASEBUZZ_ENV picks the pair:
//   EASEBUZZ_ENV = "prod" (also "production"/"live") | "test" (default)
//   test: EASEBUZZ_TEST_KEY + EASEBUZZ_TEST_SALT_KEY
//   prod: EASEBUZZ_PRODUCTION_KEY + EASEBUZZ_PROD_SALT_KEY
//   EASEBUZZ_KEY / EASEBUZZ_SALT: older generic names, used only when the pair above is not set.
//   EASEBUZZ_RETURN_URL (optional): surl/furl, e.g. https://www.doctylia.com/api/easebuzz/return.
//   EASEBUZZ_MID: informational.

export type EasebuzzEnv = "test" | "prod";

export type EasebuzzConfig = {
  key: string;
  salt: string;
  env: EasebuzzEnv;
  mid: string | null;
};

/** Every call to Easebuzz gives up after this (Hostylia: 15 s). */
export const EASEBUZZ_TIMEOUT_MS = 15_000;

const env = (name: string) => (Deno.env.get(name) || "").trim();

function configuredEnv(): EasebuzzEnv | null {
  const rawEnv = env("EASEBUZZ_ENV").toLowerCase();
  if (rawEnv === "prod" || rawEnv === "production" || rawEnv === "live") return "prod";
  if (rawEnv === "test" || rawEnv === "") return "test";
  return null;
}

/** Null when Easebuzz is not configured (missing key/salt or an unknown env). */
export function easebuzzConfig(): EasebuzzConfig | null {
  const ebzEnv = configuredEnv();
  if (!ebzEnv) return null;
  const key = (ebzEnv === "prod" ? env("EASEBUZZ_PRODUCTION_KEY") : env("EASEBUZZ_TEST_KEY")) || env("EASEBUZZ_KEY");
  const salt = (ebzEnv === "prod" ? env("EASEBUZZ_PROD_SALT_KEY") : env("EASEBUZZ_TEST_SALT_KEY")) || env("EASEBUZZ_SALT");
  if (!key || !salt) return null;
  return { key, salt, env: ebzEnv, mid: env("EASEBUZZ_MID") || null };
}

/** For logs and 503 messages: which secrets are missing. */
export function missingConfigMessage(): string {
  return configuredEnv() === "prod"
    ? "Easebuzz is not configured: set EASEBUZZ_PRODUCTION_KEY and EASEBUZZ_PROD_SALT_KEY."
    : "Easebuzz is not configured: set EASEBUZZ_TEST_KEY and EASEBUZZ_TEST_SALT_KEY.";
}

function payBase(cfg: EasebuzzConfig) {
  return cfg.env === "prod" ? "https://pay.easebuzz.in" : "https://testpay.easebuzz.in";
}
function dashboardBase(cfg: EasebuzzConfig) {
  return cfg.env === "prod" ? "https://dashboard.easebuzz.in" : "https://testdashboard.easebuzz.in";
}

export async function sha512Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type UdfFields = Partial<Record<"udf1" | "udf2" | "udf3" | "udf4" | "udf5" | "udf6" | "udf7", string>>;

const UDF_KEYS = ["udf1", "udf2", "udf3", "udf4", "udf5", "udf6", "udf7", "udf8", "udf9", "udf10"] as const;

/** key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt (udf8-10 always empty). */
export function requestHashString(
  cfg: Pick<EasebuzzConfig, "key" | "salt">,
  p: { txnid: string; amount: string; productinfo: string; firstname: string; email: string } & UdfFields,
): string {
  const udfs = UDF_KEYS.map((k) => (p as Record<string, string | undefined>)[k] ?? "");
  return [cfg.key, p.txnid, p.amount, p.productinfo, p.firstname, p.email, ...udfs, cfg.salt].join("|");
}

/** salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key */
export function reverseHashString(cfg: Pick<EasebuzzConfig, "key" | "salt">, r: Record<string, unknown>): string {
  const s = (k: string) => (r[k] == null ? "" : String(r[k]));
  const udfsDesc = [...UDF_KEYS].reverse().map((k) => s(k));
  return [cfg.salt, s("status"), ...udfsDesc, s("email"), s("firstname"), s("productinfo"), s("amount"), s("txnid"), cfg.key].join("|");
}

export function timingSafeEqualText(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a.trim().toLowerCase());
  const y = enc.encode(b.trim().toLowerCase());
  if (x.length === 0 || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function isValidReverseHash(cfg: EasebuzzConfig, r: Record<string, unknown>): Promise<boolean> {
  const got = typeof r.hash === "string" ? r.hash : "";
  if (!got) return false;
  return timingSafeEqualText(await sha512Hex(reverseHashString(cfg, r)), got);
}

/**
 * Reverse hash of an answer from the status API. The API answers over TLS to our own signed request, so
 * the hash is a second check (Hostylia): "absent" is accepted, "mismatch" never is. The API writes the
 * amount as "10.0" where the webhook writes "10.00", so the two-decimal form is accepted as well.
 */
export async function checkEntryHash(cfg: EasebuzzConfig, r: Record<string, unknown>): Promise<"ok" | "absent" | "mismatch"> {
  if (typeof r.hash !== "string" || !r.hash.trim()) return "absent";
  if (await isValidReverseHash(cfg, r)) return "ok";
  const amount = Number(r.amount);
  if (!Number.isFinite(amount)) return "mismatch";
  return (await isValidReverseHash(cfg, { ...r, amount: amount.toFixed(2) })) ? "ok" : "mismatch";
}

/** Parses a form body, or JSON when it looks like JSON (a `data` object is unwrapped). Values become strings. */
export function parseGatewayBody(raw: string, contentType: string | null): Record<string, string> {
  const trimmed = raw.trim();
  if ((contentType ?? "").toLowerCase().includes("json") || trimmed.startsWith("{")) {
    try {
      const j = JSON.parse(trimmed);
      if (j && typeof j === "object" && !Array.isArray(j)) {
        const src = j.data && typeof j.data === "object" && !Array.isArray(j.data) ? j.data : j;
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(src)) {
          if (v !== null && v !== undefined && typeof v !== "object") out[k] = String(v);
        }
        return out;
      }
    } catch {
      // fall through to form parsing
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

/**
 * A transaction notification is ours only when `key` is our merchant key AND the reverse hash matches.
 * Some senders url-decode the body once more before posting (Easebuzz's WooCommerce plugin): when the body
 * contains "%25", that encoding is tried as well. Returns the fields that verified, or null.
 */
export async function verifyPostedForm(
  cfg: EasebuzzConfig,
  raw: string,
  contentType: string | null,
): Promise<Record<string, string> | null> {
  const p = parseGatewayBody(raw, contentType);
  if (p.key === cfg.key && (await isValidReverseHash(cfg, p))) return p;
  if (raw.includes("%25")) {
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    const alt = parseGatewayBody(decoded, "application/x-www-form-urlencoded");
    if (alt.key === cfg.key && (await isValidReverseHash(cfg, alt))) return alt;
  }
  return null;
}

/** Unsigned refund notification (merchant_refund_id / refund_status, or refund_id without productinfo). */
export function isRefundNotification(p: Record<string, string>): boolean {
  return !!(p.merchant_refund_id || p.refund_status || (p.refund_id && p.productinfo === undefined));
}

// ---- input clean-up (Easebuzz refuses odd characters; Hostylia keeps letters, digits, space . -) ----

function cleanText(raw: string | null | undefined, fallback: string, max: number): string {
  const cleaned = String(raw ?? "").replace(/[^A-Za-z0-9 .-]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return cleaned || fallback;
}

export function cleanFirstname(name: string | null | undefined, fallback = "Customer"): string {
  return cleanText(name, fallback, 60);
}

export function cleanProductinfo(text: string): string {
  return cleanText(text, "Doctylia payment", 45);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Easebuzz requires an email. A missing or odd one falls back to a Doctylia mailbox. */
export function cleanEmail(email: string | null | undefined): string {
  const e = String(email ?? "").trim().toLowerCase();
  return EMAIL_RE.test(e) && e.length <= 100 ? e : (env("EASEBUZZ_FALLBACK_EMAIL") || "payments@doctylia.com");
}

/** 10-digit Indian mobile from whatever the profile holds, or null (Hostylia's normalizePhone). */
export function normalizePhone(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  const ten = digits.length > 10 ? digits.slice(-10) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** Easebuzz requires a phone: a valid Indian mobile, else a placeholder. */
export function cleanPhone(phone: string | null | undefined): string {
  return normalizePhone(phone) ?? "9999999999";
}

/** Rupees with exactly two decimals, from integer paise ("1499.00"). */
export function amountString(paise: number): string {
  return (Math.round(paise) / 100).toFixed(2);
}

/** Our order id = Easebuzz txnid: prefix + 20 random [A-Z0-9] (Easebuzz allows 40). */
export function newTxnId(prefix: "DYB" | "DYP"): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return prefix + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

// ---- API calls ----

async function postForm(url: string, body: Record<string, string>): Promise<{ ok: boolean; status: number; json: any; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(EASEBUZZ_TIMEOUT_MS),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { ok: res.ok, status: res.status, json, text };
}

export type InitiateInput = {
  txnid: string;
  amountPaise: number;
  productinfo: string;
  firstname: string;
  email: string;
  phone: string;
  surl: string;
  furl: string;
  /** {label: rupees}. Sent as split_payments (not part of the hash). */
  split?: Record<string, number> | null;
} & UdfFields;

export type InitiateResult =
  | { ok: true; accessKey: string; amount: string; sent: Record<string, string> }
  | { ok: false; error: string };

export async function initiatePayment(cfg: EasebuzzConfig, input: InitiateInput): Promise<InitiateResult> {
  const amount = amountString(input.amountPaise);
  const fields: Record<string, string> = {
    key: cfg.key,
    txnid: input.txnid,
    amount,
    productinfo: cleanProductinfo(input.productinfo),
    firstname: cleanFirstname(input.firstname),
    email: cleanEmail(input.email),
    phone: cleanPhone(input.phone),
    surl: input.surl,
    furl: input.furl,
    udf1: input.udf1 ?? "",
    udf2: input.udf2 ?? "",
    udf3: input.udf3 ?? "",
    udf4: input.udf4 ?? "",
    udf5: input.udf5 ?? "",
    udf6: input.udf6 ?? "",
    udf7: input.udf7 ?? "",
  };
  fields.hash = await sha512Hex(requestHashString(cfg, fields as any));
  if (input.split && Object.keys(input.split).length > 0) {
    fields.split_payments = JSON.stringify(input.split);
  }
  let res;
  try {
    res = await postForm(`${payBase(cfg)}/payment/initiateLink`, fields);
  } catch (e) {
    return { ok: false, error: `Easebuzz unreachable: ${String(e)}` };
  }
  if (res.json?.status === 1 && typeof res.json.data === "string" && res.json.data) {
    const { hash: _h, ...sent } = fields;
    return { ok: true, accessKey: res.json.data, amount, sent };
  }
  const why = res.json?.error_desc || res.json?.data || res.text.slice(0, 300) || `HTTP ${res.status}`;
  return { ok: false, error: String(why) };
}

export type VerifiedTransaction = {
  /** Easebuzz's status: "success", "failure", "userCancelled", "dropped", "bounced", "pending", "preinitiated", ... */
  status: string;
  easepayid: string;
  amountPaise: number;
  hash: string;
  mode: string | null;
  raw: Record<string, unknown>;
};

export type RetrieveResult =
  | { ok: true; txn: VerifiedTransaction }
  | { ok: false; error: string; notFound?: boolean };

/**
 * Asks Easebuzz (server to server) what happened to a txnid and checks the answer's reverse hash,
 * key and txnid. This is the only thing that may mark a payment paid: the browser's word never is.
 */
export async function retrieveTransaction(cfg: EasebuzzConfig, txnid: string): Promise<RetrieveResult> {
  let res;
  try {
    // v2.1 (as Hostylia): lists every attempt made for the txnid.
    res = await postForm(`${dashboardBase(cfg)}/transaction/v2.1/retrieve`, {
      key: cfg.key,
      txnid,
      hash: await sha512Hex(`${cfg.key}|${txnid}|${cfg.salt}`),
    });
  } catch (e) {
    return { ok: false, error: `Easebuzz unreachable: ${String(e)}` };
  }
  if (res.status !== 200 || !res.json || typeof res.json !== "object") {
    return { ok: false, error: `gateway HTTP ${res.status}` };
  }
  const msg = res.json.msg ?? res.json.data;
  if (typeof msg === "string") {
    return { ok: false, error: msg.slice(0, 300), notFound: /not\s+found|no transaction/i.test(msg) };
  }
  // Only entries with our txnid AND our merchant key count; a success wins, then one still in flight.
  const rows = (Array.isArray(msg) ? msg : [msg]).filter(
    (r): r is Record<string, unknown> =>
      !!r && typeof r === "object" && !Array.isArray(r) && String(r.txnid) === txnid && String(r.key ?? "") === cfg.key,
  );
  const rank: TransactionState[] = ["success", "pending", "initiated", "open", "failed"];
  rows.sort((a, b) => rank.indexOf(transactionState(String(a.status ?? ""))) - rank.indexOf(transactionState(String(b.status ?? ""))));
  const row = rows[0];
  if (!row) return { ok: false, error: "No entry with our txnid and merchant key" };
  if ((await checkEntryHash(cfg, row)) === "mismatch") return { ok: false, error: "Gateway answer failed the hash check" };
  const amount = Number(row.amount);
  if (!Number.isFinite(amount)) return { ok: false, error: "Gateway answer has no amount" };
  return {
    ok: true,
    txn: {
      status: String(row.status ?? ""),
      easepayid: String(row.easepayid ?? ""),
      amountPaise: Math.round(amount * 100),
      hash: String(row.hash ?? ""),
      mode: row.mode && row.mode !== "NA" ? String(row.mode) : null,
      raw: row,
    },
  };
}

/** What a transaction status word means (Hostylia's taxonomy). */
export type TransactionState =
  /** The money was taken. */
  | "success"
  /** A definite failure or cancellation. */
  | "failed"
  /** Checkout created, opened or abandoned (preinitiated / dropped / bounced): nothing paid, nothing in flight. */
  | "open"
  /** Handed to the bank; becomes success, failure or dropped. */
  | "initiated"
  /** The bank has not decided yet. Unknown words are treated like this too. */
  | "pending";

export function transactionState(status: string | null | undefined): TransactionState {
  const s = String(status ?? "").trim().toLowerCase().replace(/[\s_-]/g, "");
  if (s === "success") return "success";
  if (["failure", "failed", "usercancelled", "usercanceled", "cancelled", "canceled"].includes(s)) return "failed";
  if (["preinitiated", "dropped", "bounced"].includes(s)) return "open";
  if (s === "initiated") return "initiated";
  return "pending";
}

/**
 * Easebuzz statuses after which this attempt can never succeed. "dropped"/"bounced" are NOT final: the
 * same txnid can still be paid in the same checkout window, so they stay pending (Hostylia).
 */
export function isFinalFailure(status: string): boolean {
  return transactionState(status) === "failed";
}

/**
 * Our merchant_refund_id: "<payment uuid hex>A<attempt>" (Hostylia's scheme). Deterministic, so a retry
 * after a timed-out request reuses the same id and Easebuzz refuses it as a duplicate instead of
 * refunding twice. attempt = refunds of this payment already recorded + 1.
 */
export function merchantRefundId(paymentId: string, attempt: number): string {
  return `${paymentId.replace(/-/g, "").toUpperCase()}A${Math.max(1, Math.floor(attempt))}`;
}

export type RefundResult =
  | { ok: true; raw: unknown; refundId: string | null }
  | { ok: false; error: string; raw?: unknown };

/** Refund API v2: key|merchant_refund_id|easebuzz_id|refund_amount|salt. */
export async function refundTransaction(
  cfg: EasebuzzConfig,
  input: { merchantRefundId: string; easepayid: string; refundPaise: number },
): Promise<RefundResult> {
  const refund_amount = amountString(input.refundPaise);
  const body = {
    key: cfg.key,
    merchant_refund_id: input.merchantRefundId,
    easebuzz_id: input.easepayid,
    refund_amount,
    hash: await sha512Hex(`${cfg.key}|${input.merchantRefundId}|${input.easepayid}|${refund_amount}|${cfg.salt}`),
  };
  let res;
  try {
    res = await postForm(`${dashboardBase(cfg)}/transaction/v2/refund`, body);
  } catch (e) {
    return { ok: false, error: `Easebuzz unreachable: ${String(e)}` };
  }
  const j = res.json;
  // Easebuzz answers status true/1 when the refund request was accepted.
  if (j && (j.status === true || j.status === 1 || j.status === "1" || j.status === "success")) {
    return { ok: true, raw: j, refundId: j.refund_id ? String(j.refund_id) : null };
  }
  const why = j?.reason || j?.error_desc || j?.msg || j?.message || res.text.slice(0, 300) || `HTTP ${res.status}`;
  return { ok: false, error: typeof why === "string" ? why : JSON.stringify(why), raw: j ?? res.text };
}

/** Public URL of the callback function (the webhook URL goes through the site's forwarder, see api/easebuzz). */
export function callbackUrl(source: "browser" | "webhook"): string {
  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  return `${base}/functions/v1/easebuzz-callback${source === "browser" ? "?src=browser" : ""}`;
}

/**
 * surl/furl sent to Easebuzz. EASEBUZZ_RETURN_URL (https://www.doctylia.com/api/easebuzz/return, the
 * forwarder on the registered domain, like Hostylia) once that route is deployed; until then the
 * callback function directly.
 */
export function returnUrl(): string {
  const configured = env("EASEBUZZ_RETURN_URL");
  return /^https:\/\//.test(configured) ? configured : callbackUrl("browser");
}

/** What the browser needs to open the Easebuzz checkout. The key is public; the salt never leaves. */
export function checkoutPayload(cfg: EasebuzzConfig, accessKey: string) {
  // pay_url: Easebuzz hosted page, used by the browser when the checkout script cannot load (Hostylia).
  return { provider: "easebuzz" as const, key: cfg.key, env: cfg.env, access_key: accessKey, pay_url: `${payBase(cfg)}/pay/${encodeURIComponent(accessKey)}` };
}
