// Printable purchase order, WhatsApp text and helpers. Pure functions except print/download.
import type { PoDetail } from "./procurement";
import { PO_STATUS_LABEL } from "./procurement";

export interface PoClinic {
  name: string | null; address: string | null; gstin: string | null;
  licenceNo?: string | null; pharmacistReg?: string | null;
}

export const escapeHtml = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const medName = (l: { name: string; strength: string | null; form: string | null }) =>
  [l.name, l.strength].filter(Boolean).join(" ") + (l.form ? ` (${l.form})` : "");
export const dmy = (iso: string | null) => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
};

/** Total of the order at cost. */
export const poTotal = (po: Pick<PoDetail, "lines">): number =>
  round2(po.lines.reduce((s, l) => s + l.ordered_qty * l.unit_cost, 0));

/** "9876543210" -> "919876543210" when it looks like an Indian mobile, else null. */
export function indianMobileForWhatsApp(phone: string | null | undefined): string | null {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `91${d}` : null;
}

export function poWhatsAppText(po: PoDetail, clinicName: string | null): string {
  const lines = po.lines.map((l, i) => `${i + 1}. ${medName(l)} - ${l.ordered_qty}`);
  const parts = [
    `Purchase order ${po.po_number}${clinicName ? ` from ${clinicName}` : ""}`,
    "",
    ...lines,
    "",
    po.expected_date ? `Please deliver by ${dmy(po.expected_date)}.` : "",
    "Thank you.",
  ];
  return parts.filter((p, i, a) => !(p === "" && (i === 0 || a[i - 1] === ""))).join("\n").trim();
}

export function poWhatsAppHref(po: PoDetail, clinicName: string | null): string | null {
  const num = indianMobileForWhatsApp(po.supplier.phone);
  if (!num) return null;
  return `https://wa.me/${num}?text=${encodeURIComponent(poWhatsAppText(po, clinicName))}`;
}

/** Self-contained printable HTML. Every dynamic value is escaped. */
export function buildPoHtml(po: PoDetail, clinic: PoClinic): string {
  const e = escapeHtml;
  const rows = po.lines
    .map(
      (l, i) =>
        `<tr><td>${i + 1}</td><td>${e(medName(l))}</td><td class="n">${e(l.ordered_qty)}</td><td class="n">${e(money(l.unit_cost))}</td><td class="n">${e(money(round2(l.ordered_qty * l.unit_cost)))}</td></tr>`,
    )
    .join("");
  const s = po.supplier;
  const supplierLines = [
    `<strong>${e(s.name)}</strong>`,
    s.contact_person ? e(s.contact_person) : "",
    s.address ? e(s.address) : "",
    s.phone ? `Phone: ${e(s.phone)}` : "",
    s.gstin ? `GSTIN: ${e(s.gstin)}` : "",
  ].filter(Boolean);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(po.po_number)}</title><style>
body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:24px;font-size:13px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:0 0 4px}
.head{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:12px}
.meta p,.box p{margin:2px 0}
table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #999;padding:6px 8px;text-align:left}
th{background:#eee}.n{text-align:right}.total td{font-weight:bold}
.foot{margin-top:28px;color:#555;font-size:11px}
</style></head><body>
<div class="head"><div><h1>${e(clinic.name || "Purchase order")}</h1>${clinic.address ? `<p>${e(clinic.address)}</p>` : ""}${clinic.gstin ? `<p>GSTIN: ${e(clinic.gstin)}</p>` : ""}${clinic.licenceNo ? `<p>Drug Licence No: ${e(clinic.licenceNo)}</p>` : ""}${clinic.pharmacistReg ? `<p>Registered pharmacist: Reg. ${e(clinic.pharmacistReg)}</p>` : ""}</div>
<div class="meta"><h2>PURCHASE ORDER</h2><p><strong>${e(po.po_number)}</strong></p><p>Date: ${e(dmy(po.order_date))}</p>${po.expected_date ? `<p>Expected by: ${e(dmy(po.expected_date))}</p>` : ""}<p>Status: ${e(PO_STATUS_LABEL[po.status] ?? po.status)}</p></div></div>
<div class="box"><h2>Supplier</h2>${supplierLines.map((l) => `<p>${l}</p>`).join("")}</div>
<table><thead><tr><th>#</th><th>Medicine</th><th class="n">Qty</th><th class="n">Unit cost (Rs)</th><th class="n">Amount (Rs)</th></tr></thead><tbody>${rows}
<tr class="total"><td colspan="4" class="n">Total at cost</td><td class="n">${e(money(poTotal(po)))}</td></tr></tbody></table>
<p class="foot">Computer generated purchase order. Amounts are at cost, before GST.</p>
</body></html>`;
}

/** Opens the document in a new window and prints it. Returns false if the browser blocked the window. */
export function printPoHtml(html: string): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
  return true;
}
