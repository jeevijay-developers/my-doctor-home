import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PoDetailDialog from "./PoDetailDialog";

vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1", clinic_name: "My Clinic", address: "1 Road", city: "Pune", pincode: "411001", gstin: "G1" } }) }));
vi.mock("@/hooks/usePharmacyLicence", () => ({ usePharmacyLicence: () => ({ licenceNo: "KA-1", pharmacistReg: null, loading: false }) }));
const pdf = vi.hoisted(() => ({ downloadPoPdf: vi.fn() }));
vi.mock("@/lib/pharmacy/poPdf", () => pdf);
const proc = vi.hoisted(() => ({ fetchPoDetail: vi.fn(), setPoStatus: vi.fn(), closePoShort: vi.fn() }));
vi.mock("@/lib/pharmacy/procurement", async (orig) => ({ ...(await orig<typeof import("@/lib/pharmacy/procurement")>()), ...proc }));

const detail = (o = {}) => ({
  id: "po1", po_number: "PO-1", status: "draft", order_date: "2026-12-01", expected_date: null, closed_reason: null, supplier_id: "s1",
  supplier: { name: "Acme", phone: "9876543210", email: null, gstin: null, address: null, contact_person: null },
  lines: [{ line_id: "l1", item_id: "i1", name: "Dolo", strength: "650", form: "tablet", ordered_qty: 10, received_qty: 4, remaining_qty: 6, unit_cost: 2, line_value: 20 }],
  receipts: [{ id: "g1", grn_number: "GRN-9", received_date: "2026-12-02", supplier_invoice_number: "INV-5", supplier_invoice_date: null, value: 8 }],
  ...o,
});
const show = async (status: string, canWrite = true, o = {}) => {
  proc.fetchPoDetail.mockResolvedValue(detail({ status, ...o }));
  const h = { onClose: vi.fn(), onChanged: vi.fn(), onEdit: vi.fn(), onReceive: vi.fn() };
  render(<PoDetailDialog poId="po1" canWrite={canWrite} {...h} />);
  await screen.findByText("Purchase order PO-1");
  return h;
};
const has = (name: RegExp) => screen.queryByRole("button", { name }) !== null;

beforeEach(() => {
  proc.fetchPoDetail.mockReset();
  proc.setPoStatus.mockReset().mockResolvedValue(undefined);
  proc.closePoShort.mockReset().mockResolvedValue(undefined);
});

describe("PoDetailDialog", () => {
  it("shows lines, totals and receipts", async () => {
    await show("sent");
    expect(screen.getByText("Dolo 650 (tablet)")).toBeInTheDocument();
    expect(screen.getByText("GRN-9")).toBeInTheDocument();
    expect(screen.getByText("Invoice INV-5")).toBeInTheDocument();
  });

  it("draft: edit, mark sent, cancel; no receive or close short", async () => {
    await show("draft");
    expect(has(/^edit$/i) && has(/mark sent/i) && has(/cancel order/i)).toBe(true);
    expect(has(/^receive$/i) || has(/close short/i)).toBe(false);
  });

  it("sent: receive and cancel only", async () => {
    await show("sent");
    expect(has(/^receive$/i) && has(/cancel order/i)).toBe(true);
    expect(has(/^edit$/i) || has(/mark sent/i) || has(/close short/i)).toBe(false);
  });

  it("partially received: receive and close short, no cancel", async () => {
    await show("partially_received");
    expect(has(/^receive$/i) && has(/close short/i)).toBe(true);
    expect(has(/cancel order/i)).toBe(false);
  });

  it("final statuses and read-only users get no write actions", async () => {
    await show("received");
    expect(has(/^receive$/i) || has(/cancel order/i) || has(/close short/i) || has(/^edit$/i)).toBe(false);
    expect(has(/print/i) && has(/download pdf/i)).toBe(true);
  });

  it("read-only user sees no actions on a draft", async () => {
    await show("draft", false);
    expect(has(/mark sent|^edit$|cancel order|^receive$/i)).toBe(false);
    expect(screen.queryByText(/send on whatsapp/i)).not.toBeInTheDocument();
  });

  it("offers a WhatsApp link for an Indian mobile", async () => {
    await show("sent");
    expect(screen.getByText(/send on whatsapp/i).closest("a")!.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  });

  it("receive hands the PO to the caller", async () => {
    const h = await show("sent");
    fireEvent.click(screen.getByRole("button", { name: /^receive$/i }));
    expect(h.onReceive).toHaveBeenCalledWith({ id: "po1", supplier_id: "s1", po_number: "PO-1" });
  });

  it("mark sent calls the API and notifies", async () => {
    const h = await show("draft");
    fireEvent.click(screen.getByRole("button", { name: /mark sent/i }));
    await waitFor(() => expect(proc.setPoStatus).toHaveBeenCalledWith("po1", "sent"));
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
  });

  it("cancel needs confirmation", async () => {
    await show("sent");
    fireEvent.click(screen.getByRole("button", { name: /cancel order/i }));
    expect(proc.setPoStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /yes, cancel order/i }));
    await waitFor(() => expect(proc.setPoStatus).toHaveBeenCalledWith("po1", "cancelled"));
  });

  it("close short requires a reason", async () => {
    await show("partially_received");
    fireEvent.click(screen.getByRole("button", { name: /^close short$/i }));
    const confirm = screen.getByRole("button", { name: /close order short/i });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(proc.closePoShort).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "  Supplier out of stock " } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(proc.closePoShort).toHaveBeenCalledWith("po1", "Supplier out of stock"));
  });

  it("Download PDF builds the PDF with the clinic licence", async () => {
    await show("sent");
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    await waitFor(() => expect(pdf.downloadPoPdf).toHaveBeenCalledWith(expect.objectContaining({ po_number: "PO-1" }), expect.objectContaining({ name: "My Clinic", licenceNo: "KA-1" })));
  });
});
