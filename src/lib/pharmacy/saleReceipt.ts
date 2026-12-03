// A small self-contained HTML bill for one pharmacy sale. Every dynamic value is HTML-escaped.
import type { SaleDetail } from "@/lib/pharmacy/sales";
import { PAYMENT_LABEL, STATUS_LABEL } from "@/lib/pharmacy/sales";

export interface ReceiptClinic { name?: string | null; address?: string | null; city?: string | null; gstin?: string | null; phone?: string | null; licenceNo?: string | null; pharmacistReg?: string | null }

export const escapeHtml = (v: unknown): string =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const money = (n: number) => `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const IST_DT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
/** "03 Dec 2026, 04:15 pm" in IST. */
export const formatIstDateTime = (iso: string): string => IST_DT.format(new Date(iso));
/** "Jan 2027" style expiry, from an ISO date. */
export const formatExpiry = (iso: string): string =>
  new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

/** Bill number shown to people: the invoice number, else the label number. */
export const saleBillNo = (s: { invoice_number: string | null; label_number: number | null }): string =>
  s.invoice_number || (s.label_number !== null ? `#${s.label_number}` : "");

export function buildSaleReceiptHtml(sale: SaleDetail, clinic: ReceiptClinic = {}): string {
  const e = escapeHtml;
  const place = [clinic.address, clinic.city].filter(Boolean).join(", ");
  const rows = sale.lines.map((l) => {
    const name = l.strength ? `${l.name} ${l.strength}` : l.name;
    const returned = l.returned_qty > 0 ? `<div class="sub">Returned: ${e(l.returned_qty)}</div>` : "";
    return `<tr><td>${e(name)}<div class="sub">Batch ${e(l.batch_number)}, exp ${e(formatExpiry(l.expiry_date))}</div>${returned}</td>`
      + `<td class="r">${e(l.qty)}</td><td class="r">${e(money(l.unit_price))}</td><td class="r">${e(money(l.line_total))}</td></tr>`;
  }).join("");
  const pay = sale.payment_status === "paid"
    ? `Paid${sale.payment_method ? ` by ${e(PAYMENT_LABEL[sale.payment_method] ?? sale.payment_method)}` : ""}${sale.payment_reference ? ` (ref ${e(sale.payment_reference)})` : ""}`
    : e(STATUS_LABEL[sale.payment_status]);
  const bill = saleBillNo(sale);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${e(bill)}</title><style>
body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:16px;max-width:360px}
h1{font-size:15px;margin:0}.c{text-align:center}.sub{font-size:10px;color:#555}
table{width:100%;border-collapse:collapse;margin-top:8px}th,td{padding:3px 0;vertical-align:top;text-align:left}
th{border-bottom:1px solid #000;font-size:11px}.r{text-align:right}
.tot td{border-top:1px solid #000;font-weight:bold}hr{border:0;border-top:1px dashed #888}
</style></head><body>
<div class="c"><h1>${e(clinic.name || "Pharmacy")}</h1>${place ? `<div class="sub">${e(place)}</div>` : ""}${clinic.phone ? `<div class="sub">Phone: ${e(clinic.phone)}</div>` : ""}${clinic.gstin ? `<div class="sub">GSTIN: ${e(clinic.gstin)}</div>` : ""}${clinic.licenceNo ? `<div class="sub">Drug Licence No: ${e(clinic.licenceNo)}</div>` : ""}${clinic.pharmacistReg ? `<div class="sub">Registered pharmacist: Reg. ${e(clinic.pharmacistReg)}</div>` : ""}</div>
<hr>
<div>Bill no: <b>${e(bill || "-")}</b></div>
<div>Date: ${e(formatIstDateTime(sale.created_at))}</div>
<div>Customer: ${e(sale.patient_name || "Walk-in")}</div>
${sale.prescriber_name ? `<div>Prescriber: ${e(sale.prescriber_name)}</div>` : ""}
<table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody>
<tfoot><tr class="tot"><td colspan="3">Total (incl. GST)</td><td class="r">${e(money(sale.total_amount))}</td></tr>
<tr><td colspan="3" class="sub">GST included</td><td class="r sub">${e(money(sale.gst_amount))}</td></tr></tfoot></table>
<hr><div>Payment: ${pay}</div>
</body></html>`;
}

/** Opens the bill in a new window and prints it; if popups are blocked, prints from an offscreen iframe. */
export function printSaleReceipt(html: string): void {
  const w = window.open("", "_blank", "width=420,height=640");
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
    return;
  }
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-9999px;top:0;width:400px;height:600px;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc || !frame.contentWindow) { frame.remove(); return; }
  doc.open();
  doc.write(html);
  doc.close();
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 1000);
}
