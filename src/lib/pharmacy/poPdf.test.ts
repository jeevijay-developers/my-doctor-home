import { describe, expect, it } from "vitest";
import { buildPoPdf } from "./poPdf";
import type { PoDetail } from "./procurement";

const line = (i: number) => ({ line_id: `l${i}`, item_id: `i${i}`, name: `Medicine number ${i}`, strength: "500", form: "tablet", ordered_qty: i + 1, received_qty: 0, remaining_qty: i + 1, unit_cost: 2.5, line_value: 0 });
const po = (n: number, over: Partial<PoDetail> = {}): PoDetail => ({
  id: "p1", po_number: "PO/7", status: "sent", order_date: "2026-12-01", expected_date: "2026-12-10", closed_reason: null, supplier_id: "s1",
  supplier: { name: "Acme", phone: "98765 43210", email: null, gstin: "27ABCDE1234F1Z5", address: "1 Main Road", contact_person: "Ravi" },
  lines: Array.from({ length: n }, (_, i) => line(i)), receipts: [], ...over,
});
const clinic = { name: "Clinic", address: "Addr", gstin: "G1", licenceNo: "KA-1", pharmacistReg: "R-2" };

describe("buildPoPdf", () => {
  it("makes a one page PDF for one line", () => {
    const doc = buildPoPdf(po(1), clinic);
    expect(doc.getNumberOfPages()).toBe(1);
    expect(doc.output().startsWith("%PDF")).toBe(true);
  });
  it("breaks 80 lines over several pages", () => {
    const doc = buildPoPdf(po(80), clinic);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.output().startsWith("%PDF")).toBe(true);
  });
  it("does not throw on null and empty fields", () => {
    const sup = { name: "", phone: null, email: null, gstin: null, address: null, contact_person: null };
    expect(() => buildPoPdf(po(0, { supplier: sup, expected_date: null }), { name: null, address: null, gstin: null })).not.toThrow();
  });
});
