import { describe, expect, it } from "vitest";
import {
  buildRecallRecordHtml, classifyRecallRow, confirmationMatches, contactListToCsv, deliveryWords, recallFormIssue, recallHistoryToCsv,
  summarizeRecallTrace, type RecallTraceRow,
} from "./recall";

const row = (over: Partial<RecallTraceRow>): RecallTraceRow => ({
  sale_id: "s1", sale_date: "2026-12-01T10:00:00Z", patient_id: "p1", patient_name: "Asha",
  patient_phone: "9876543210", patient_record_missing: false, qty: 1, ...over,
});

describe("recall trace classification", () => {
  it("separates anonymous, record-missing, no-phone and reachable rows", () => {
    expect(classifyRecallRow(row({ patient_id: null, patient_name: null, patient_phone: null }))).toBe("anonymous");
    expect(classifyRecallRow(row({ patient_record_missing: true, patient_name: null, patient_phone: null }))).toBe("record_missing");
    expect(classifyRecallRow(row({ patient_phone: "  " }))).toBe("no_phone");
    expect(classifyRecallRow(row({}))).toBe("reachable");
  });

  it("counts a patient once however many sales they have", () => {
    const s = summarizeRecallTrace([
      row({ sale_id: "s1" }), row({ sale_id: "s2" }),
      row({ sale_id: "s3", patient_id: "p2" }),
      row({ sale_id: "s4", patient_id: null, patient_phone: null }),
    ]);
    expect(s).toEqual({ reachablePatients: 2, anonymousSales: 1, recordMissingSales: 0, noPhoneSales: 0, totalSales: 4 });
  });
});


describe("recall screen helpers", () => {
  it("matches the typed batch number ignoring case and spaces, never empty", () => {
    expect(confirmationMatches(" ab-12 ", "AB-12")).toBe(true);
    expect(confirmationMatches("ab-1", "AB-12")).toBe(false);
    expect(confirmationMatches("", "")).toBe(false);
  });

  it("requires a reason, a note for Other and a note of at most 500 characters", () => {
    expect(recallFormIssue("", "")).toMatch(/reason/i);
    expect(recallFormIssue("other", "  ")).toMatch(/note/i);
    expect(recallFormIssue("spurious", "")).toBeNull();
    expect(recallFormIssue("spurious", "x".repeat(501))).toMatch(/500/);
  });

  it("builds a contact list with every sale, reachable or not", () => {
    const csv = contactListToCsv([
      row({}), row({ sale_id: "s2", patient_id: null, patient_name: null, patient_phone: null }),
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Name,Phone,Date,Qty,Status");
    expect(lines[1]).toContain("Asha,9876543210");
    expect(lines[1]).toContain("Will be notified");
    expect(lines[2]).toContain("Anonymous");
    expect(lines).toHaveLength(3);
  });

  it("describes delivery in words", () => {
    expect(deliveryWords({ sent: 3, waiting: 1, failed: 0 })).toBe("Sent 3, waiting 1, failed 0");
  });

  it("escapes values in the printed record", () => {
    const html = buildRecallRecordHtml({
      itemName: "<b>Tab</b>", strength: null, batchNumber: "B1", expiryDate: "2027-01-01", reason: "spurious", note: "<script>x</script>",
      result: { recall_id: "r1", patients_notified: 2, stock_zeroed: 5, anonymous_sales: 1, unreachable_sales: 0, supplier_name: "Acme" },
    });
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;b&gt;Tab&lt;/b&gt;");
    expect(html).toContain("Acme");
  });

  it("exports the history with the reason label", () => {
    const csv = recallHistoryToCsv([{
      id: "r1", created_at: "2026-12-01T10:00:00Z", item_name: "Tab", strength: "500mg", batch_number: "B1", expiry_date: null, supplier_name: null,
      reason_code: "spurious", note: null, stock_zeroed: 4, sales_count: 3, patients_notified: 2, anonymous_sales: 1, unreachable_sales: 0,
      delivery: { sent: 1, waiting: 1, failed: 0 },
    }]);
    expect(csv.split("\r\n")[1]).toContain("Spurious or counterfeit");
  });
});
