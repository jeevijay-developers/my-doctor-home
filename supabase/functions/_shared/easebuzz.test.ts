import { describe, expect, it } from "vitest";
import {
  amountString,
  checkEntryHash,
  isRefundNotification,
  merchantRefundId,
  normalizePhone,
  transactionState,
  verifyPostedForm,
  cleanFirstname,
  cleanPhone,
  cleanProductinfo,
  isFinalFailure,
  newTxnId,
  requestHashString,
  reverseHashString,
  sha512Hex,
} from "./easebuzz.ts";

// Easebuzz's public TEST credentials (no real money): used only to pin the hash formulas against an
// answer the Easebuzz test server actually gave on 2026-12-28.
const cfg = { key: "ZO79U1I9X", salt: "2YL5WMUBX" };

describe("Easebuzz hashes", () => {
  it("builds the request hash string key|txnid|amount|productinfo|firstname|email|udf1..10|salt", () => {
    expect(
      requestHashString(cfg, { txnid: "T1", amount: "10.00", productinfo: "Probe", firstname: "Test", email: "a@b.co", udf1: "booking", udf2: "id" }),
    // udf3..udf10 are empty: eight empty fields between "id" and the salt.
    ).toBe("ZO79U1I9X|T1|10.00|Probe|Test|a@b.co|booking|id|||||||||2YL5WMUBX");
  });

  it("matches the reverse hash Easebuzz returned for a real test transaction (amount exactly as returned)", async () => {
    const row = {
      key: "ZO79U1I9X", txnid: "PROBE1798450436756", status: "preinitiated", amount: "10.0",
      email: "test@example.com", firstname: "Test", productinfo: "Probe",
      udf1: "", udf2: "", udf3: "", udf4: "", udf5: "", udf6: "", udf7: "", udf8: "", udf9: "", udf10: "",
    };
    const expected = "abbb148257898bcc4c5f46220b23453b9689144dcc59e20bbcd4404545a25119bd043a2f1688dd7c69f71e9b9bc553e577c332bb4bb232628bc384bcdbfa0096";
    expect(await sha512Hex(reverseHashString(cfg, row))).toBe(expected);
    // "10.00" (what we send) would NOT match: amounts must be hashed as Easebuzz returns them.
    expect(await sha512Hex(reverseHashString(cfg, { ...row, amount: "10.00" }))).not.toBe(expected);
  });
});

describe("Easebuzz field clean-up", () => {
  it("formats paise as rupees with two decimals", () => {
    expect(amountString(149900)).toBe("1499.00");
    expect(amountString(75050)).toBe("750.50");
  });

  it("keeps only characters Easebuzz accepts", () => {
    expect(cleanFirstname("Ravi Kümar <script>")).toBe("Ravi K mar script");
    expect(cleanFirstname("   ")).toBe("Customer");
    expect(cleanProductinfo("Doctylia pro annual plan!")).toBe("Doctylia pro annual plan");
    expect(cleanPhone("+91 98765-43210")).toBe("9876543210");
  });

  it("makes 23-character order ids from the allowed alphabet", () => {
    const id = newTxnId("DYB");
    expect(id).toMatch(/^DYB[A-Z0-9]{20}$/);
    expect(newTxnId("DYP")).not.toBe(newTxnId("DYP"));
  });

  it("treats cancels and failures as final, processing states as not", () => {
    expect(isFinalFailure("userCancelled")).toBe(true);
    expect(isFinalFailure("failure")).toBe(true);
    expect(isFinalFailure("pending")).toBe(false);
    expect(isFinalFailure("preinitiated")).toBe(false);
    // Hostylia: an abandoned checkout can still be paid in the same window, so it is not final.
    expect(isFinalFailure("dropped")).toBe(false);
    expect(isFinalFailure("bounced")).toBe(false);
  });

  it("maps status words like Hostylia", () => {
    expect(transactionState("success")).toBe("success");
    expect(transactionState("user_cancelled")).toBe("failed");
    expect(transactionState("dropped")).toBe("open");
    expect(transactionState("initiated")).toBe("initiated");
    expect(transactionState("something new")).toBe("pending");
  });

  it("accepts only valid Indian mobiles, with a placeholder for Easebuzz", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("9876543210");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("5876543210")).toBeNull();
    expect(cleanPhone(null)).toBe("9999999999");
  });

  it("makes deterministic merchant refund ids", () => {
    expect(merchantRefundId("1e7d2aa9-0000-4000-8000-00000000abcd", 2)).toBe("1E7D2AA9000040008000" + "00000000ABCDA2");
  });
});

const fullCfg = { ...cfg, env: "test" as const, mid: null };
const realRow = {
  key: "ZO79U1I9X", txnid: "PROBE1798450436756", status: "preinitiated", amount: "10.0",
  email: "test@example.com", firstname: "Test", productinfo: "Probe",
  udf1: "", udf2: "", udf3: "", udf4: "", udf5: "", udf6: "", udf7: "", udf8: "", udf9: "", udf10: "",
  hash: "abbb148257898bcc4c5f46220b23453b9689144dcc59e20bbcd4404545a25119bd043a2f1688dd7c69f71e9b9bc553e577c332bb4bb232628bc384bcdbfa0096",
};

describe("Easebuzz signature checks", () => {
  it("checks status API entries: ok, two-decimal fallback, absent, mismatch", async () => {
    expect(await checkEntryHash(fullCfg, realRow)).toBe("ok");
    const twoDecimalHash = await sha512Hex(reverseHashString(cfg, { ...realRow, amount: "10.00" }));
    expect(await checkEntryHash(fullCfg, { ...realRow, hash: twoDecimalHash })).toBe("ok");
    expect(await checkEntryHash(fullCfg, { ...realRow, hash: "" })).toBe("absent");
    expect(await checkEntryHash(fullCfg, { ...realRow, status: "success" })).toBe("mismatch");
  });

  it("accepts a posted form only with our key and a matching hash", async () => {
    const body = new URLSearchParams(realRow).toString();
    expect(await verifyPostedForm(fullCfg, body, "application/x-www-form-urlencoded")).not.toBeNull();
    expect(await verifyPostedForm(fullCfg, new URLSearchParams({ ...realRow, status: "success" }).toString(), null)).toBeNull();
    expect(await verifyPostedForm(fullCfg, new URLSearchParams({ ...realRow, key: "OTHER" }).toString(), null)).toBeNull();
    // JSON bodies too.
    expect(await verifyPostedForm(fullCfg, JSON.stringify(realRow), "application/json")).not.toBeNull();
  });

  it("recognises unsigned refund notifications", () => {
    expect(isRefundNotification({ merchant_refund_id: "X", refund_status: "queued" })).toBe(true);
    expect(isRefundNotification({ txnid: "DYB1", productinfo: "x", status: "success" })).toBe(false);
  });
});
