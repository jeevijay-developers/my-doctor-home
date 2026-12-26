// A prescription is marked issued when it leaves the clinic: share link, print, PDF. Smart prescribing only.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import PrescriptionShare from "./PrescriptionShare";
import { SlipPreviewDialog, useSlipActions } from "./prescriptions/SlipPreviewDialog";
import { clearErxEnabledCache } from "@/lib/rx/issue";
import type { Prescription } from "./prescriptions/rxShared";
import type { PrescriptionSlipData } from "./PrescriptionSlip";
import { createTableMock } from "@/test/tableMock";
import { toast } from "sonner";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import("@/test/tableMock").createTableMock> }));
const erx = vi.hoisted(() => ({ enabled: false, loading: false }));
const pdf = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: erx.loading }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1" } }) }));
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: pdf }));
vi.mock("./prescriptions/DispenseButton", () => ({ DispenseButton: () => null }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const issued = () => mock.current.rpc.mock.calls.filter((c) => c[0] === "issue_prescription");
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic", slug: "t" } as unknown as Parameters<typeof useSlipActions>[0];
const byId = (() => undefined) as unknown as Parameters<typeof useSlipActions>[1];
const row = {
  id: "rx1", patient_id: null, visit_id: null, practitioner_id: null, patient_name: "Asha", diagnosis: "Cough",
  medications: "", medicines: [], date: "2026-12-24", extra: {}, template_snapshot: null,
} as unknown as Prescription;
const slipData = {
  id: "rx1", patient_id: null, patient_name: "Asha", diagnosis: "Cough", medications: "", medicines: [], advice: null,
  diet_advice: null, lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null, date: "2026-12-24",
  patient_age: null, patient_weight: null, patient_gender: null, visit: null, vitals: null,
} as PrescriptionSlipData;

function setErx(on: boolean) {
  erx.enabled = on;
  erx.loading = false;
  mock.current.rpcs.clinic_erx_enabled = () => ({ data: on, error: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearErxEnabledCache();
  pdf.mockReset().mockResolvedValue(true); // a file was saved
  mock.current = createTableMock();
  mock.current.tables.prescription_shares = { data: null };
  mock.current.rpcs.create_prescription_share = () => ({ data: { token: "t".repeat(64) }, error: null });
  mock.current.rpcs.issue_prescription = () => ({ data: { issued: true }, error: null });
  mock.current.invoke.mockResolvedValue({ data: { ok: true, status: "sent" } as never, error: null });
  setErx(true);
});

const never = () => new Promise(() => {});
/** Ways the issue step can go wrong; none may delay or break the action itself. */
const BROKEN: [string, () => void][] = [
  ["issuing is refused", () => { mock.current.rpcs.issue_prescription = () => ({ data: null, error: { message: "FORBIDDEN" } }); }],
  ["issuing never answers", () => { mock.current.rpcs.issue_prescription = never; }],
  ["the access check fails", () => { mock.current.rpcs.clinic_erx_enabled = () => { throw new Error("network"); }; }],
  ["the access check never answers", () => { mock.current.rpcs.clinic_erx_enabled = never; }],
];

describe("PrescriptionShare", () => {
  const share = () => {
    render(<PrescriptionShare prescriptionId="rx1" patientName="Asha" patientPhone="9876543210" doctorName="Rao" />);
    fireEvent.click(screen.getByRole("button", { name: /share on whatsapp/i }));
  };

  it("issues once when the link was created", async () => {
    share();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await settle();
    expect(issued()).toEqual([["issue_prescription", { _id: "rx1" }]]);
  });

  it("does not issue with smart prescribing off", async () => {
    setErx(false);
    share();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await settle();
    expect(issued()).toHaveLength(0);
  });

  it("issues when Share is clicked before the screen's access check has answered", async () => {
    erx.enabled = false;
    erx.loading = true; // clinic_erx_enabled itself answers true
    share();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await settle();
    expect(mock.current.rpc).toHaveBeenCalledWith("clinic_erx_enabled", { _doctor_id: "doc-1" });
    expect(issued()).toEqual([["issue_prescription", { _id: "rx1" }]]);
  });

  it("does not issue when the link could not be created", async () => {
    mock.current.rpcs.create_prescription_share = () => ({ data: null, error: { message: "NOT_ALLOWED" } });
    share();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(issued()).toHaveLength(0);
  });

  for (const [what, breakIt] of BROKEN) {
    it(`still sends the link when ${what}`, async () => {
      breakIt();
      share();
      await waitFor(() => expect(toast.success).toHaveBeenCalled(), { timeout: 900 });
      expect(toast.error).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByRole("button", { name: /share on whatsapp/i })).toBeEnabled());
    });
  }
});

describe("slip actions: download and WhatsApp from the list", () => {
  const actions = () => renderHook(() => useSlipActions(profile, byId)).result;

  it("asks nothing about smart prescribing until something leaves the clinic", async () => {
    actions();
    await settle();
    expect(mock.current.rpc).not.toHaveBeenCalled();
  });

  for (const on of [true, false]) {
    const times = on ? 1 : 0;
    const label = on ? "issues once with smart prescribing on" : "never issues with smart prescribing off";

    it(`direct download ${label}`, async () => {
      setErx(on);
      const r = actions();
      await act(() => r.current.downloadPrescriptionDirect(row));
      await settle();
      expect(pdf).toHaveBeenCalledTimes(1);
      expect(issued()).toHaveLength(times);
    });

    it(`preview download ${label}`, async () => {
      setErx(on);
      const r = actions();
      await act(() => r.current.openSlip(row));
      await settle();
      expect(issued()).toHaveLength(0); // looking at it does not issue it
      await act(async () => { await r.current.downloadSlip(); });
      await settle();
      expect(issued()).toHaveLength(times);
    });

    it(`WhatsApp share ${label}`, async () => {
      setErx(on);
      const r = actions();
      await act(() => r.current.shareOnWhatsApp(row));
      await settle();
      expect(toast.success).toHaveBeenCalled();
      expect(issued()).toHaveLength(times);
    });
  }

  it("does not issue when no file was saved", async () => {
    pdf.mockResolvedValue(false);
    const r = actions();
    await act(() => r.current.downloadPrescriptionDirect(row));
    await act(() => r.current.openSlip(row));
    await act(async () => { await r.current.downloadSlip(); });
    await settle();
    expect(pdf).toHaveBeenCalledTimes(2);
    expect(issued()).toHaveLength(0);
  });

  it("issues a download whose access check answers late", async () => {
    let answer: (v: unknown) => void = () => {};
    mock.current.rpcs.clinic_erx_enabled = () => new Promise((r) => { answer = r; });
    const r = actions();
    await act(() => r.current.downloadPrescriptionDirect(row));
    expect(r.current.downloadingPrescription).toBeNull(); // finished without waiting for the check
    expect(issued()).toHaveLength(0);
    answer({ data: true, error: null });
    await settle();
    expect(issued()).toHaveLength(1);
  });

  for (const [what, breakIt] of BROKEN) {
    it(`download and share still finish when ${what}`, async () => {
      breakIt();
      const r = actions();
      await act(() => r.current.downloadPrescriptionDirect(row));
      expect(r.current.downloadingPrescription).toBeNull();
      await act(() => r.current.shareOnWhatsApp(row));
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.error).not.toHaveBeenCalled();
    });
  }

  it("does not issue when the PDF or the link failed", async () => {
    const r = actions();
    pdf.mockRejectedValue(new Error("canvas"));
    await act(() => r.current.downloadPrescriptionDirect(row).catch(() => {}));
    mock.current.rpcs.create_prescription_share = () => ({ data: null, error: { message: "NOT_ALLOWED" } });
    await act(() => r.current.shareOnWhatsApp(row));
    await settle();
    expect(issued()).toHaveLength(0);
  });
});

describe("slip preview: print", () => {
  let print: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    print = vi.spyOn(window, "print").mockImplementation(() => {
      window.dispatchEvent(new Event("beforeprint"));
      window.dispatchEvent(new Event("afterprint"));
    });
  });
  afterEach(() => { print.mockRestore(); document.body.classList.remove("printing-prescription-slip"); });

  const open = () => render(
    <SlipPreviewDialog open onClose={() => {}} profile={profile} byId={byId} prescription={slipData}
      patientPhone={null} onDownload={() => {}} canViewPrescriptions={false} />,
  );
  const clickPrint = async (times: number) => {
    fireEvent.click(screen.getByRole("button", { name: /print/i }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(times));
    await settle();
  };

  it("issues once per print with smart prescribing on", async () => {
    open();
    await clickPrint(1);
    expect(issued()).toEqual([["issue_prescription", { _id: "rx1" }]]);
    await clickPrint(2);
    expect(issued()).toHaveLength(2);
  });

  it("never issues with smart prescribing off", async () => {
    setErx(false);
    open();
    await clickPrint(1);
    expect(issued()).toHaveLength(0);
  });

  it("issues when the print is requested, without waiting for afterprint", async () => {
    print.mockImplementation(() => { window.dispatchEvent(new Event("beforeprint")); });
    open();
    await clickPrint(1);
    expect(issued()).toHaveLength(1);
  });

  for (const [what, breakIt] of BROKEN) {
    it(`printing can be repeated when ${what}`, async () => {
      breakIt();
      open();
      await clickPrint(1);
      await clickPrint(2);
      expect(toast.error).not.toHaveBeenCalled();
    });
  }

  it("ignores a print that is not this slip, and any print after closing", async () => {
    const { unmount } = open();
    act(() => { window.dispatchEvent(new Event("beforeprint")); });
    await settle();
    unmount();
    document.body.classList.add("printing-prescription-slip");
    act(() => { window.dispatchEvent(new Event("beforeprint")); });
    await settle();
    expect(issued()).toHaveLength(0);
  });
});
