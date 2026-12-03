// Purchase order as a real, text-drawn PDF (no html2canvas). Helvetica has no rupee glyph, so "Rs." is used.
import jsPDF from "jspdf";
import type { PoDetail } from "./procurement";
import { PO_STATUS_LABEL } from "./procurement";
import { dmy, medName, poTotal, type PoClinic } from "./poDocument";

const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MARGIN = 40;
const ROW_H = 16;
const FOOTER_NOTE = "Computer generated purchase order. Amounts are at cost, before GST.";

export function buildPoPdf(po: PoDetail, clinic: PoClinic): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const right = W - MARGIN;
  const bottom = H - 50;
  const cols = { n: MARGIN + 4, med: MARGIN + 30, qty: right - 190, cost: right - 100, amt: right - 4 };
  const lines = po.lines ?? [];
  const sup = po.supplier ?? { name: "", phone: null, email: null, gstin: null, address: null, contact_person: null };
  let y = 50;

  // Clinic block (left) and PO meta (right)
  doc.setTextColor(20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(clinic.name || "Purchase order", MARGIN, y, { maxWidth: W / 2 - MARGIN });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  let cy = y + 16;
  const clinicLines = [
    ...(clinic.address ? (doc.splitTextToSize(clinic.address, W / 2 - MARGIN) as string[]) : []),
    clinic.gstin ? `GSTIN: ${clinic.gstin}` : "",
    clinic.licenceNo ? `Drug Licence No: ${clinic.licenceNo}` : "",
    clinic.pharmacistReg ? `Registered pharmacist: Reg. ${clinic.pharmacistReg}` : "",
  ].filter(Boolean);
  for (const l of clinicLines) { doc.text(l, MARGIN, cy); cy += 12; }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("PURCHASE ORDER", right, y, { align: "right" });
  doc.setFontSize(10);
  let my = y + 16;
  doc.text(po.po_number || "", right, my, { align: "right" });
  doc.setFont("helvetica", "normal");
  const meta = [
    `Date: ${dmy(po.order_date)}`,
    po.expected_date ? `Expected by: ${dmy(po.expected_date)}` : "",
    `Status: ${PO_STATUS_LABEL[po.status] ?? po.status ?? ""}`,
  ].filter(Boolean);
  for (const m of meta) { my += 12; doc.text(m, right, my, { align: "right" }); }

  y = Math.max(cy, my) + 8;
  doc.setDrawColor(40);
  doc.setLineWidth(1.2);
  doc.line(MARGIN, y, right, y);
  y += 18;

  // Supplier block
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Supplier", MARGIN, y);
  y += 14;
  doc.setFontSize(11);
  doc.text(sup.name || "", MARGIN, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const supLines = [
    sup.contact_person ?? "",
    ...(sup.address ? (doc.splitTextToSize(sup.address, W - 2 * MARGIN) as string[]) : []),
    sup.phone ? `Phone: ${sup.phone}` : "",
    sup.gstin ? `GSTIN: ${sup.gstin}` : "",
  ].filter(Boolean);
  for (const l of supLines) { y += 12; doc.text(l, MARGIN, y); }
  y += 20;

  const drawHeader = () => {
    doc.setFillColor(238, 238, 238);
    doc.rect(MARGIN, y - 11, right - MARGIN, ROW_H, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(20);
    doc.text("#", cols.n, y);
    doc.text("Medicine", cols.med, y);
    doc.text("Qty", cols.qty, y, { align: "right" });
    doc.text("Unit cost (Rs.)", cols.cost, y, { align: "right" });
    doc.text("Amount (Rs.)", cols.amt, y, { align: "right" });
    y += ROW_H;
    doc.setFont("helvetica", "normal");
  };

  drawHeader();
  const medWidth = cols.qty - 40 - cols.med;
  lines.forEach((l, i) => {
    const med = doc.splitTextToSize(medName(l), medWidth) as string[];
    const h = Math.max(ROW_H, med.length * 12 + 4);
    if (y + h > bottom - 30) { doc.addPage(); y = 50; drawHeader(); }
    doc.setFontSize(9.5);
    doc.text(String(i + 1), cols.n, y);
    doc.text(med, cols.med, y);
    doc.text(String(l.ordered_qty ?? ""), cols.qty, y, { align: "right" });
    doc.text(money(l.unit_cost ?? 0), cols.cost, y, { align: "right" });
    doc.text(money(Math.round(((l.ordered_qty ?? 0) * (l.unit_cost ?? 0) + Number.EPSILON) * 100) / 100), cols.amt, y, { align: "right" });
    doc.setDrawColor(210);
    doc.setLineWidth(0.5);
    doc.line(MARGIN, y + h - 11, right, y + h - 11);
    y += h;
  });

  // Total
  if (y + 40 > bottom) { doc.addPage(); y = 50; }
  y += 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text("Total at cost", cols.cost, y, { align: "right" });
  doc.text(`Rs. ${money(poTotal({ lines }))}`, cols.amt, y, { align: "right" });
  y += 26;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(100);
  doc.text(FOOTER_NOTE, MARGIN, y);

  // Page numbers
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(120);
    doc.text(`Page ${p} of ${pages}`, W / 2, H - 28, { align: "center" });
  }
  return doc;
}

export function downloadPoPdf(po: PoDetail, clinic: PoClinic): void {
  const name = (po.po_number || "purchase-order").replace(/[^A-Za-z0-9_-]+/g, "_");
  buildPoPdf(po, clinic).save(`${name}.pdf`);
}
