import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

const rpcMock = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpcMock(...a) },
}));
const pdfMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: (...a: unknown[]) => pdfMock(...a) }));
const profileState = { isStaff: false, can: (_k: string) => true };
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => profileState }));
const accessState = { visible: true, loading: false };
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => accessState }));

import InspectionPackExport from "./InspectionPackExport";
import { validateInspectionRange } from "@/lib/pharmacyInspectionPackCsv";

const emptyPack = { h1_register: [], ndps_register: [], stock_movements: [], license_details: {} };

function setup(packResult: unknown = { data: emptyPack, error: null }) {
  rpcMock.mockImplementation((fn: string) => {
    if (fn === "get_inspection_pack") return Promise.resolve(packResult);
    return Promise.resolve({ data: "log-id", error: null });
  });
  return render(<InspectionPackExport doctorId="doc-1" />);
}

beforeEach(() => {
  rpcMock.mockReset();
  pdfMock.mockClear();
  profileState.isStaff = false;
  profileState.can = () => true;
  accessState.visible = true;
  accessState.loading = false;
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

const load = async () => {
  fireEvent.click(screen.getByRole("button", { name: /prepare inspection pack/i }));
  await waitFor(() => expect(screen.getAllByText(/no records in this period/i).length).toBe(3));
};

describe("validateInspectionRange", () => {
  it("rejects reversed, missing and over-long ranges", () => {
    expect(validateInspectionRange("2026-02-01", "2026-01-01")).toMatch(/on or after/);
    expect(validateInspectionRange("", "2026-01-01")).toMatch(/both/);
    expect(validateInspectionRange("2024-01-01", "2026-01-01")).toMatch(/366/);
    expect(validateInspectionRange("2026-01-01", "2026-12-01")).toBeNull();
  });
});

describe("InspectionPackExport", () => {
  it("renders nothing when pharmacy is not visible or staff lacks pharmacy.view", () => {
    accessState.visible = false;
    const { container } = setup();
    expect(container).toBeEmptyDOMElement();
  });

  it("hides from staff without pharmacy.view", () => {
    profileState.isStaff = true;
    profileState.can = () => false;
    const { container } = setup();
    expect(container).toBeEmptyDOMElement();
  });

  it("fetches only on click, passes the clinic and range, and shows empty states and 'Not set'", async () => {
    setup();
    expect(rpcMock).not.toHaveBeenCalled();
    await load();
    expect(rpcMock).toHaveBeenCalledWith("get_inspection_pack", expect.objectContaining({ _doctor_id: "doc-1" }));
    expect(screen.getAllByText("Not set").length).toBe(4);
  });

  it("renders H1 rows from the RPC result", async () => {
    setup({
      data: {
        ...emptyPack,
        h1_register: [{
          sale_id: "s1", event_at: "2026-11-01T10:00:00+00:00", direction: "dispensed",
          prescriber_name_snapshot: "Dr. A Sharma", prescriber_address_snapshot: "x", patient_id: null,
          item_id: "i1", item_name: "Alprazolam 0.5mg", qty: 10,
        }],
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: /prepare inspection pack/i }));
    await waitFor(() => expect(screen.getByText("Alprazolam 0.5mg")).toBeInTheDocument());
    expect(screen.getByText("Dr. A Sharma")).toBeInTheDocument();
  });

  it("shows an error state when the RPC fails and offers no downloads", async () => {
    setup({ data: null, error: { message: "boom" } });
    fireEvent.click(screen.getByRole("button", { name: /prepare inspection pack/i }));
    await waitFor(() => expect(screen.getByText(/couldn't load/i)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /download pdf/i })).toBeNull();
  });

  it("disables loading and shows a message for a reversed range", () => {
    setup();
    fireEvent.change(screen.getByLabelText(/^to/i), { target: { value: "2000-01-01" } });
    expect(screen.getByRole("button", { name: /prepare inspection pack/i })).toBeDisabled();
  });

  it("PDF download uses the shared pipeline, then logs the export", async () => {
    setup();
    await load();
    fireEvent.click(screen.getByRole("button", { name: /download pdf/i }));
    await waitFor(() =>
      expect(rpcMock).toHaveBeenCalledWith("log_pharmacy_compliance_export", expect.objectContaining({ _format: "pdf" })),
    );
    expect(pdfMock).toHaveBeenCalledTimes(1);
    expect(pdfMock.mock.calls[0][1]).toMatch(/^InspectionPack_.*\.pdf$/);
  });

  it("CSV download logs the export and does not use the PDF pipeline", async () => {
    setup();
    await load();
    fireEvent.click(screen.getByRole("button", { name: /download csv/i }));
    await waitFor(() =>
      expect(rpcMock).toHaveBeenCalledWith("log_pharmacy_compliance_export", expect.objectContaining({ _format: "csv" })),
    );
    expect(pdfMock).not.toHaveBeenCalled();
  });

  it("clears the loaded pack when the dates change", async () => {
    setup();
    await load();
    fireEvent.change(screen.getByLabelText(/^from/i), { target: { value: "2026-01-01" } });
    expect(screen.queryByRole("button", { name: /download pdf/i })).toBeNull();
  });

  it("shows the new registers and retention notes when the pack carries them", async () => {
    setup({
      data: {
        ...emptyPack,
        dispensing_mode: "doctor_dispensary",
        schedule_k_register: [{ label_number: 12, sale_date: "2026-12-01", patient_name: "Asha Rao", item_name: "Amox", qty: 5 }],
        ndps_form_3d: [], ndps_form_3e: [], ndps_form_3h: [], schedule_x_register: [], ndps_day_close_status: [],
        mode_change_log: [],
        retention_notes: { schedule_k: "2 years" },
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: /prepare inspection pack/i }));
    expect(await screen.findByText("Schedule K Register")).toBeInTheDocument();
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByText("NDPS Form 3D (daily account)")).toBeInTheDocument();
    expect(screen.getByText("Schedule K: 2 years")).toBeInTheDocument();
    expect(screen.getByText(/Not recorded in the app/)).toBeInTheDocument();
  });
});
