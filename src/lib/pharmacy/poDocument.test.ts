import { describe, expect, it } from "vitest";
import { buildPoHtml, escapeHtml, indianMobileForWhatsApp, poTotal, poWhatsAppHref, poWhatsAppText } from "./poDocument";
import type { PoDetail } from "./procurement";

const po = (over: Partial<PoDetail> = {}): PoDetail => ({
  id: "p1", po_number: "PO-7", status: "sent", order_date: "2026-12-01", expected_date: "2026-12-10", closed_reason: null, supplier_id: "s1",
  supplier: { name: "Acme <Pharma>", phone: "98765 43210", email: null, gstin: "27ABCDE1234F1Z5", address: "1 Main & Co", contact_person: null },
  lines: [
    { line_id: "l1", item_id: "i1", name: "Dolo", strength: "650", form: "tablet", ordered_qty: 10, received_qty: 0, remaining_qty: 10, unit_cost: 2.5, line_value: 25 },
    { line_id: "l2", item_id: "i2", name: "<script>x</script>", strength: null, form: null, ordered_qty: 3, received_qty: 0, remaining_qty: 3, unit_cost: 10.1, line_value: 30.3 },
  ],
  receipts: [],
  ...over,
});

describe("poDocument", () => {
  it("escapes html", () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  });

  it("escapes every dynamic value in the document", () => {
    const html = buildPoHtml(po(), { name: "Clinic <b>", address: "Addr \"q\"", gstin: "G&1" });
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).toContain("Acme &lt;Pharma&gt;");
    expect(html).toContain("Clinic &lt;b&gt;");
    expect(html).toContain("G&amp;1");
  });

  it("totals at cost", () => {
    expect(poTotal(po())).toBe(55.3);
    const html = buildPoHtml(po(), { name: "C", address: null, gstin: null });
    expect(html).toContain("55.30");
    expect(html).toContain("10/12/2026");
  });

  it("recognises Indian mobiles only", () => {
    expect(indianMobileForWhatsApp("98765 43210")).toBe("919876543210");
    expect(indianMobileForWhatsApp("+91 98765-43210")).toBe("919876543210");
    expect(indianMobileForWhatsApp("09876543210")).toBe("919876543210");
    expect(indianMobileForWhatsApp("0224567890")).toBeNull();
    expect(indianMobileForWhatsApp("12345")).toBeNull();
    expect(indianMobileForWhatsApp(null)).toBeNull();
  });

  it("builds a wa.me link listing the lines, or none without a mobile", () => {
    const href = poWhatsAppHref(po(), "My Clinic")!;
    expect(href.startsWith("https://wa.me/919876543210?text=")).toBe(true);
    const text = decodeURIComponent(href.split("text=")[1]);
    expect(text).toContain("PO-7");
    expect(text).toContain("1. Dolo 650 (tablet) - 10");
    expect(text).toBe(poWhatsAppText(po(), "My Clinic"));
    expect(poWhatsAppHref(po({ supplier: { ...po().supplier, phone: "022-4567" } }), null)).toBeNull();
  });

  it("prints licence lines only when present, escaped", () => {
    const base = { name: "C", address: null, gstin: null };
    const without = buildPoHtml(po(), base);
    expect(without).not.toContain("Drug Licence");
    expect(without).not.toContain("Registered pharmacist");
    const html = buildPoHtml(po(), { ...base, licenceNo: "KA<1>", pharmacistReg: "R&2" });
    expect(html).toContain("Drug Licence No: KA&lt;1&gt;");
    expect(html).toContain("Registered pharmacist: Reg. R&amp;2");
  });
});
