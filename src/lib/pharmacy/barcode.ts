// Pure barcode helpers for the pharmacy scanning features (no DOM, no network).

const GS = "\x1d"; // GS1 FNC1 separator as emitted by keyboard-wedge scanners

export interface Gs1Data {
  gtin?: string;
  batch?: string;
  /** ISO date (YYYY-MM-DD). YYMMDD with day 00 means the last day of that month. */
  expiry?: string;
  qty?: number;
}

/**
 * Cleans a raw scanner string: drops a leading AIM symbology identifier (e.g. "]d2"),
 * removes CR/LF/ETX/TAB and other control characters, and trims. The GS1 group separator
 * (chr 29) is KEPT inside the string because parseGs1 and the database lookup need it; it is
 * trimmed from both ends.
 */
export function normalizeScan(raw: string): string {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/^\][A-Za-z][0-9A-Za-z]/, "");
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[\x00-\x1c\x1e-\x1f\x7f]/g, "");
  // eslint-disable-next-line no-control-regex
  s = s.replace(/^\x1d+|\x1d+$/g, "");
  return s.trim();
}

/** True when a normalised string could plausibly be a barcode (6-128 printable chars, no spaces). */
export function isLikelyBarcode(raw: string): boolean {
  const s = normalizeScan(raw);
  // eslint-disable-next-line no-control-regex
  return /^[\x21-\x7e\x1d]{6,128}$/.test(s);
}

const FIXED: Record<string, number> = {
  "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2,
};
const VARIABLE_MAX: Record<string, number> = { "10": 20, "21": 20, "30": 8, "37": 8, "240": 30, "241": 30 };

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function gs1DateToIso(yymmdd: string): string | undefined {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return undefined;
  // GS1 century rule simplified: pharmacy expiries are in this century.
  const year = 2000 + yy;
  const last = daysInMonth(year, mm);
  const day = dd === 0 ? last : dd;
  if (day > last) return undefined;
  return `${year}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function gtinCheckDigitOk(gtin: string): boolean {
  if (!/^\d{14}$/.test(gtin)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(gtin[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(gtin[13]);
}

function collect(out: Gs1Data, ai: string, value: string) {
  if (ai === "01" && /^\d{14}$/.test(value)) out.gtin = value;
  else if (ai === "10" && value) out.batch = value;
  else if (ai === "17") {
    const iso = gs1DateToIso(value);
    if (iso) out.expiry = iso;
  } else if ((ai === "30" || ai === "37") && /^\d{1,8}$/.test(value)) {
    const n = Number(value);
    if (n > 0 && out.qty === undefined) out.qty = n;
  }
}

function parseParenthesised(s: string): Gs1Data | null {
  if (!/^\(\d{2,4}\)/.test(s)) return null;
  const out: Gs1Data = {};
  const re = /\((\d{2,4})\)([^(]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) collect(out, m[1], m[2].split(GS).join("").trim());
  return out;
}

function parseRaw(s: string): Gs1Data | null {
  // Must start with a GTIN AI, be long enough, and the GTIN's check digit must be right;
  // this keeps ordinary 1D barcodes that merely begin with "01" from being misread.
  if (s.length <= 16 || !s.startsWith("01") || !gtinCheckDigitOk(s.slice(2, 16))) return null;
  const out: Gs1Data = {};
  let i = 0;
  while (i < s.length) {
    if (s[i] === GS) {
      i++;
      continue;
    }
    const two = s.slice(i, i + 2);
    const three = s.slice(i, i + 3);
    if (FIXED[two] !== undefined) {
      const len = FIXED[two];
      const value = s.slice(i + 2, i + 2 + len);
      if (value.length < len) break; // truncated: stop, keep what we have
      collect(out, two, value);
      i += 2 + len;
      continue;
    }
    const ai = VARIABLE_MAX[two] !== undefined ? two : VARIABLE_MAX[three] !== undefined ? three : null;
    if (!ai) break; // unknown AI: cannot know its length, stop safely
    const max = VARIABLE_MAX[ai];
    const start = i + ai.length;
    let end = s.indexOf(GS, start);
    if (end === -1) end = s.length;
    // Without a separator a variable field cannot be bounded earlier; cap at its max length.
    const value = s.slice(start, Math.min(end, start + max));
    collect(out, ai, value);
    i = start + value.length;
  }
  return out;
}

/** Parses a GS1 string (parenthesised or raw FNC1 form). Returns null when it is not GS1. */
export function parseGs1(code: string): Gs1Data | null {
  const s = normalizeScan(code);
  if (!s) return null;
  const data = parseParenthesised(s) ?? parseRaw(s);
  if (!data) return null;
  return data.gtin || data.batch || data.expiry || data.qty !== undefined ? data : null;
}
