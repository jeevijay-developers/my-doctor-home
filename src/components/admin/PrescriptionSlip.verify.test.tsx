// The verification line on the slip, and how a prescription's code reaches it (smart prescribing only).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import PrescriptionSlip, { type PrescriptionSlipData } from "./PrescriptionSlip";
import { SlipPreviewDialog, OffscreenSlip, useSlipActions, clearReservedCodes } from "./prescriptions/SlipPreviewDialog";
import { clearErxEnabledCache } from "@/lib/rx/issue";
import { defaultTemplateConfig } from "@/lib/prescriptionTemplate/defaults";
import { createTableMock } from "@/test/tableMock";
import type { Prescription } from "./prescriptions/rxShared";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import("@/test/tableMock").createTableMock> }));
const pdf = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: pdf }));
vi.mock("./prescriptions/DispenseButton", () => ({ DispenseButton: () => null }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const profile = {
  full_name: "Test Doctor", specialization: "Dermatologist", qualifications: "MBBS, MD",
  clinic_name: "Test Clinic", address: "123 Main St", city: "Testville", phone: "9999999999",
};
const base: PrescriptionSlipData = {
  id: "rx-1", patient_id: null, patient_name: "John Doe", diagnosis: "Acute bronchitis",
  medications: null, medicines: [], advice: null, diet_advice: null, lifestyle_advice: null,
  follow_up_date: null, follow_up_instructions: null, date: "2026-08-10",
  patient_age: 34, patient_weight: 70, patient_gender: "male", visit: null, vitals: null,
};
const show = (p: PrescriptionSlipData) =>
  render(<PrescriptionSlip open onClose={() => {}} profile={profile} prescription={p} onDownload={() => {}} />);

describe("PrescriptionSlip verification line", () => {
  it("prints the line with the origin and code when the prescription has one", () => {
    show({ ...base, verifyCode: "ABCDEF123456" });
    expect(screen.getByText(`Verify this prescription: ${window.location.origin}/rx-verify/ABCDEF123456`)).toBeInTheDocument();
  });

  it("prints nothing extra without a code", () => {
    const { unmount } = show(base);
    expect(screen.queryByText(/Verify this prescription/)).not.toBeInTheDocument();
    unmount();
    show({ ...base, verifyCode: null });
    expect(screen.queryByText(/Verify this prescription/)).not.toBeInTheDocument();
  });

  it("prints the line at the end of the body when the layout is pre-printed", () => {
    const cfg = { ...defaultTemplateConfig(), letterhead: "preprinted" as const, preprintedTopMm: 40, preprintedBottomMm: 20 };
    show({ ...base, verifyCode: "ABCDEF123456", template_snapshot: cfg });
    expect(screen.getByText(/Verify this prescription: .*\/rx-verify\/ABCDEF123456/)).toBeInTheDocument();
  });

  it("prints nothing extra on stationery without a code", () => {
    const cfg = { ...defaultTemplateConfig(), letterhead: "preprinted" as const };
    show({ ...base, template_snapshot: cfg });
    expect(screen.queryByText(/Verify this prescription/)).not.toBeInTheDocument();
  });
});

const clinic = { id: "clinic-1", full_name: "Test Doctor" } as unknown as Parameters<typeof useSlipActions>[0];
const byId = (() => undefined) as unknown as Parameters<typeof useSlipActions>[1];
const listRow = {
  id: "rx-1", doctor_id: "clinic-1", patient_id: null, visit_id: null, practitioner_id: null, patient_name: "John",
  diagnosis: null, medications: "", medicines: [], date: "2026-12-20",
} as unknown as Prescription;
// A row whose detail (extra, template) is already loaded.
const rxRow = { ...listRow, extra: {}, template_snapshot: null } as Prescription;

const calls = (fn: string) => mock.current.rpc.mock.calls.filter((c) => c[0] === fn);
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

function setErx(on: boolean) {
  mock.current.rpcs.clinic_erx_enabled = () => ({ data: on, error: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearErxEnabledCache();
  clearReservedCodes();
  pdf.mockReset().mockResolvedValue(true);
  mock.current = createTableMock();
  mock.current.tables.prescriptions = { data: { extra: {}, template_snapshot: null, verify_code: null } };
  mock.current.rpcs.issue_prescription = () => ({ data: { issued: true }, error: null });
  mock.current.rpcs.reserve_verify_code = () => ({ data: "NEWCODE12345", error: null });
  setErx(true);
});

describe("the stored code reaches the slip", () => {
  it("selects verify_code with the detail and shows a stored code while smart prescribing is on", async () => {
    mock.current.tables.prescriptions = { data: { extra: {}, template_snapshot: null, verify_code: "STORED123456" } };
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip(listRow); });
    const q = mock.current.queries.find((x) => x.table === "prescriptions");
    expect(q?.ops.some((o) => o[0] === "select" && String(o[1]).includes("verify_code"))).toBe(true);
    expect(result.current.slipPrescription?.verifyCode).toBe("STORED123456");
  });

  it("uses the code of a row whose detail is already loaded", async () => {
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip({ ...rxRow, verify_code: "LOADED123456" }); });
    expect(result.current.slipPrescription?.verifyCode).toBe("LOADED123456");
  });

  it("shows no line with smart prescribing off, even for a stored code", async () => {
    setErx(false);
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip({ ...rxRow, verify_code: "LOADED123456" }); });
    expect(result.current.slipPrescription?.id).toBe("rx-1");
    expect(result.current.slipPrescription).not.toHaveProperty("verifyCode");
  });

  it("falls back to the old select when the database has no verify_code column yet", async () => {
    mock.current.tables.prescriptions = (ops) => {
      const sel = ops.find((o) => o[0] === "select");
      return String(sel?.[1]).includes("verify_code")
        ? { data: null, error: { code: "42703" } }
        : { data: { extra: {}, template_snapshot: null } };
    };
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip(listRow); });
    expect(result.current.slipPrescription?.id).toBe("rx-1");
    expect(result.current.slipPrescription).not.toHaveProperty("verifyCode");
  });
});

describe("a new prescription gets its code before the file or print exists", () => {
  it("asks nothing until something is shown or leaves the clinic", async () => {
    renderHook(() => useSlipActions(clinic, byId));
    await settle();
    expect(mock.current.rpc).not.toHaveBeenCalled();
  });

  it("the preview Download puts the reserved code on the slip before the PDF, then issues", async () => {
    const Host = ({ onReady }: { onReady: (a: ReturnType<typeof useSlipActions>) => void }) => {
      const slip = useSlipActions(clinic, byId);
      onReady(slip);
      return (
        <SlipPreviewDialog open={slip.slipOpen} onClose={() => {}} profile={clinic} byId={byId}
          prescription={slip.slipPrescription} patientPhone={null} onDownload={slip.downloadSlip} canViewPrescriptions={false} />
      );
    };
    let actions!: ReturnType<typeof useSlipActions>;
    render(<Host onReady={(a) => { actions = a; }} />);
    await act(async () => { await actions.openSlip(rxRow); });
    expect(screen.queryByText(/Verify this prescription/)).not.toBeInTheDocument();
    let textAtPdf: string | null = null;
    let issuedAtPdf = -1;
    pdf.mockImplementation(async () => { textAtPdf = document.body.textContent; issuedAtPdf = calls("issue_prescription").length; return true; });
    fireEvent.click(screen.getByRole("button", { name: /download/i }));
    await waitFor(() => expect(pdf).toHaveBeenCalled());
    expect(textAtPdf).toContain("/rx-verify/NEWCODE12345");
    expect(issuedAtPdf).toBe(0); // not issued before the file exists
    await settle();
    expect(calls("issue_prescription")).toHaveLength(1);
  });

  it("the direct Download renders the reserved code off-screen before the PDF is made", async () => {
    const Host = ({ onReady }: { onReady: (a: ReturnType<typeof useSlipActions>) => void }) => {
      const slip = useSlipActions(clinic, byId);
      onReady(slip);
      return <OffscreenSlip profile={clinic} byId={byId} prescription={slip.downloadingPrescription} />;
    };
    let actions!: ReturnType<typeof useSlipActions>;
    render(<Host onReady={(a) => { actions = a; }} />);
    let lineAtPdf: string | null = null;
    pdf.mockImplementation(async () => { lineAtPdf = document.body.textContent; return true; });
    void actions.downloadPrescriptionDirect(rxRow);
    await waitFor(() => expect(pdf).toHaveBeenCalled());
    expect(lineAtPdf).toContain("/rx-verify/NEWCODE12345");
    await settle();
    expect(calls("issue_prescription")).toHaveLength(1);
  });

  it("a failed download never issues the prescription", async () => {
    pdf.mockResolvedValue(false);
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.downloadPrescriptionDirect(rxRow); });
    await settle();
    expect(calls("reserve_verify_code")).toHaveLength(1);
    expect(calls("issue_prescription")).toHaveLength(0);
  });

  it("with smart prescribing off nothing is reserved and the slip has no line", async () => {
    setErx(false);
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip(rxRow); });
    await act(async () => { await result.current.downloadSlip(); });
    await settle();
    expect(calls("reserve_verify_code")).toHaveLength(0);
    expect(calls("issue_prescription")).toHaveLength(0);
    expect(result.current.slipPrescription).not.toHaveProperty("verifyCode");
    expect(pdf).toHaveBeenCalledTimes(1);
  });

  it("downloads without a line when the reservation fails", async () => {
    mock.current.rpcs.reserve_verify_code = () => ({ data: null, error: { message: "FORBIDDEN" } });
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip(rxRow); });
    await act(async () => { await result.current.downloadSlip(); });
    expect(pdf).toHaveBeenCalledTimes(1);
    expect(result.current.slipPrescription).not.toHaveProperty("verifyCode");
  });

  it("does not save another slip when a different one was opened while waiting for the code", async () => {
    let release: (v: unknown) => void = () => {};
    mock.current.rpcs.reserve_verify_code = () => new Promise((r) => { release = r; });
    const { result } = renderHook(() => useSlipActions(clinic, byId));
    await act(async () => { await result.current.openSlip(rxRow); });
    let download!: Promise<void>;
    act(() => { download = result.current.downloadSlip(); });
    await act(async () => { await result.current.openSlip({ ...rxRow, id: "rx-2" } as Prescription); });
    await act(async () => { release({ data: "NEWCODE12345", error: null }); await download; });
    expect(pdf).not.toHaveBeenCalled();
    expect(result.current.slipPrescription?.id).toBe("rx-2");
    expect(result.current.slipPrescription).not.toHaveProperty("verifyCode");
  });
});

describe("Print", () => {
  let print: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { print = vi.spyOn(window, "print").mockImplementation(() => {}); });
  afterEach(() => { print.mockRestore(); document.body.classList.remove("printing-prescription-slip"); });
  const open = () => render(
    <SlipPreviewDialog open onClose={() => {}} profile={clinic} byId={byId} prescription={base}
      patientPhone={null} onDownload={() => {}} canViewPrescriptions={false} />,
  );

  it("shows the reserved code on the slip before the browser prints", async () => {
    let textAtPrint = "";
    print.mockImplementation(() => { textAtPrint = document.body.textContent ?? ""; });
    open();
    fireEvent.click(screen.getByRole("button", { name: /print/i }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(textAtPrint).toContain("/rx-verify/NEWCODE12345");
  });

  it("prints without a line with smart prescribing off", async () => {
    setErx(false);
    let textAtPrint = "";
    print.mockImplementation(() => { textAtPrint = document.body.textContent ?? ""; });
    open();
    fireEvent.click(screen.getByRole("button", { name: /print/i }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(textAtPrint).not.toContain("Verify this prescription");
    expect(calls("reserve_verify_code")).toHaveLength(0);
  });
});
