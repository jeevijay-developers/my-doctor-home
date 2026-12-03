import { describe, expect, it, vi } from "vitest";
import { buildSaleReceiptHtml, escapeHtml, formatExpiry, saleBillNo } from "./saleReceipt";
import type { SaleDetail } from "./sales";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const sale: SaleDetail = {
  id: "s1", created_at: "2026-12-03T10:45:00Z", sale_type: "otc", total_amount: 120.5, gst_amount: 12.5,
  payment_status: "paid", payment_method: "upi", payment_reference: "123456789012", patient_name: "<b>Asha</b>",
  label_number: 7, invoice_number: null, prescriber_name: null,
  lines: [{ line_id: "l1", item_id: "i1", name: "Para <script>", strength: "500mg", form: "tablet", batch_number: "B&1", expiry_date: "2027-03-31",
    qty: 10, unit_price: 12.05, gst_rate: 12, line_total: 120.5, returned_qty: 2, returnable_qty: 8 }],
};

describe("saleReceipt", () => {
  it("escapes html", () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });
  it("escapes every dynamic field in the bill", () => {
    const html = buildSaleReceiptHtml(sale, { name: "Clinic <x>", address: "1 A&B", gstin: "G\"1" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Asha");
    expect(html).toContain("&lt;b&gt;Asha&lt;/b&gt;");
    expect(html).toContain("Clinic &lt;x&gt;");
    expect(html).toContain("B&amp;1");
    expect(html).toContain("G&quot;1");
  });
  it("shows totals, GST, payment and returned qty", () => {
    const html = buildSaleReceiptHtml(sale, { name: "C" });
    expect(html).toContain("Rs. 120.50");
    expect(html).toContain("Rs. 12.50");
    expect(html).toContain("Paid by UPI");
    expect(html).toContain("ref 123456789012");
    expect(html).toContain("Returned: 2");
    expect(html).toContain("#7");
    expect(html).toContain("03 Dec 2026");
  });
  it("uses Walk-in and Pay later", () => {
    const html = buildSaleReceiptHtml({ ...sale, patient_name: null, payment_status: "unpaid", payment_method: null, payment_reference: null, invoice_number: "INV-1" });
    expect(html).toContain("Walk-in");
    expect(html).toContain("Payment: Pay later");
    expect(html).toContain("INV-1");
  });
  it("formats helpers", () => {
    expect(formatExpiry("2027-03-31")).toBe("Mar 2027");
    expect(saleBillNo({ invoice_number: null, label_number: null })).toBe("");
  });
  it("prints the drug licence and pharmacist only when present, escaped", () => {
    const html = buildSaleReceiptHtml(sale, { name: "C", licenceNo: "KA-<1>", pharmacistReg: "R&2" });
    expect(html).toContain("Drug Licence No: KA-&lt;1&gt;");
    expect(html).toContain("Registered pharmacist: Reg. R&amp;2");
    const none = buildSaleReceiptHtml(sale, { name: "C" });
    expect(none).not.toContain("Drug Licence");
    expect(none).not.toContain("Registered pharmacist");
  });
});
