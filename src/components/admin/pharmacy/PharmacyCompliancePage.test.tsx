import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import PharmacyCompliancePage from "./PharmacyCompliancePage";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const access = vi.fn();
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access() }));
const profileState = { isStaff: false, can: (_k: string) => true };
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doc-1", clinic_name: "Sunrise Clinic" }, ...profileState }),
}));

const downloadCsv = vi.fn();
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()),
  downloadCsv: (...a: unknown[]) => downloadCsv(...a),
}));

const lib = {
  fetchLicenseAlerts: vi.fn(),
  fetchLicenseDetails: vi.fn(),
  fetchH1Register: vi.fn(),
  fetchNdpsRegister: vi.fn(),
  fetchDispensingMode: vi.fn(),
  setDispensingMode: vi.fn(),
  fetchModeChangeLog: vi.fn(),
  fetchScheduleK: vi.fn(),
  fetchScheduleX: vi.fn(),
  fetchNdpsForm: vi.fn(),
  fetchDayCloseStatus: vi.fn(),
  closeNdpsDay: vi.fn(),
};
vi.mock("@/lib/pharmacyCompliance", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacyCompliance")>()),
  fetchLicenseAlerts: (...a: unknown[]) => lib.fetchLicenseAlerts(...a),
  fetchLicenseDetails: (...a: unknown[]) => lib.fetchLicenseDetails(...a),
  fetchH1Register: (...a: unknown[]) => lib.fetchH1Register(...a),
  fetchNdpsRegister: (...a: unknown[]) => lib.fetchNdpsRegister(...a),
  fetchDispensingMode: (...a: unknown[]) => lib.fetchDispensingMode(...a),
  setDispensingMode: (...a: unknown[]) => lib.setDispensingMode(...a),
  fetchModeChangeLog: (...a: unknown[]) => lib.fetchModeChangeLog(...a),
  fetchScheduleK: (...a: unknown[]) => lib.fetchScheduleK(...a),
  fetchScheduleX: (...a: unknown[]) => lib.fetchScheduleX(...a),
  fetchNdpsForm: (...a: unknown[]) => lib.fetchNdpsForm(...a),
  fetchDayCloseStatus: (...a: unknown[]) => lib.fetchDayCloseStatus(...a),
  closeNdpsDay: (...a: unknown[]) => lib.closeNdpsDay(...a),
}));

const confirmedDispensary = { mode: "doctor_dispensary", confirmed: true };
const dayRow = (date: string, status = "open", id = "i1", name = "Morphine") => ({
  close_date: date, item_id: id, item_name: name, movement_count: 2, opening_stock: 10, closing_stock: 8,
  status, closed_at: null, closed_by: null, late_entry_count: 0,
});
const formRow = (over: Record<string, unknown>) => ({
  form: "3D", entry_date: "2026-12-01", item_id: "i1", item_name: "Morphine", strength: "10 mg",
  opening_stock: 10, qty_received: 0, received_from: null, document_ref: null, qty_dispensed: 2, qty_returned: 0,
  qty_other_adjustments: 0, closing_stock: 8, dispensed_to: [{ patient_ref: "abcdef12-0000", name: "Asha Rao", address: "x", qty: 2 }],
  authorised_limit: null, day_closed: false, closed_at: null, patient_id: null, patient_name: null, patient_address: null,
  patient_phone: null, illness: null, drug_qty: null, remarks: null, sale_id: null, ...over,
});

const renderPage = () => render(<MemoryRouter><PharmacyCompliancePage /></MemoryRouter>);
const openTab = async (name: RegExp) => {
  const t = await screen.findByRole("tab", { name });
  t.focus();
  fireEvent.mouseDown(t);
  fireEvent.click(t);
};
const show = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /show registers/i }));
  await waitFor(() => expect(lib.fetchDayCloseStatus).toHaveBeenCalled());
};

beforeEach(() => {
  access.mockReset();
  access.mockReturnValue({ visible: true, loading: false });
  profileState.isStaff = false;
  profileState.can = () => true;
  downloadCsv.mockReset();
  Object.values(lib).forEach((f) => f.mockReset());
  lib.fetchLicenseAlerts.mockResolvedValue([]);
  lib.fetchLicenseDetails.mockResolvedValue({ pharmacy_license_number: "KA-123", pharmacy_license_expiry: null, pharmacist_registration_number: null, pharmacist_registration_expiry: null });
  lib.fetchH1Register.mockResolvedValue([]);
  lib.fetchNdpsRegister.mockResolvedValue([]);
  lib.fetchDispensingMode.mockResolvedValue({ mode: "licensed_pharmacy", confirmed: true });
  lib.fetchModeChangeLog.mockResolvedValue([]);
  lib.fetchScheduleK.mockResolvedValue([]);
  lib.fetchScheduleX.mockResolvedValue([]);
  lib.fetchNdpsForm.mockResolvedValue([]);
  lib.fetchDayCloseStatus.mockResolvedValue([]);
  lib.closeNdpsDay.mockResolvedValue(1);
  window.print = vi.fn();
});

describe("PharmacyCompliancePage", () => {
  it("renders nothing sensitive when the pharmacy module is not visible", () => {
    access.mockReturnValue({ visible: false, loading: false });
    renderPage();
    expect(screen.queryByRole("heading", { name: "Compliance" })).toBeNull();
    expect(screen.getByText(/not available/i)).toBeInTheDocument();
  });

  it("renders the page when visible", async () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Compliance" })).toBeInTheDocument();
    await screen.findByText(/current mode/i);
  });

  describe("dispensing mode card", () => {
    it("lets the owner switch mode after a confirmation that states the consequences", async () => {
      lib.setDispensingMode.mockResolvedValue(undefined);
      renderPage();
      await screen.findByText(/current mode/i);
      fireEvent.click(screen.getByRole("button", { name: /switch to this mode/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText(/past sales keep the mode/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/label numbers/i)).toBeInTheDocument();
      expect(lib.setDispensingMode).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("button", { name: /confirm change/i }));
      await waitFor(() => expect(lib.setDispensingMode).toHaveBeenCalledWith("doctor_dispensary"));
    });

    it("shows staff the mode read-only, with no change buttons", async () => {
      profileState.isStaff = true;
      profileState.can = (k) => k === "pharmacy.view";
      renderPage();
      await screen.findByText(/current mode/i);
      expect(screen.queryByRole("button", { name: /switch to this mode|use this mode/i })).toBeNull();
      expect(screen.getByText(/only the clinic owner can change the dispensing mode/i)).toBeInTheDocument();
    });

    it("shows the unconfirmed prompt and lets the owner choose", async () => {
      lib.fetchDispensingMode.mockResolvedValue({ mode: null, confirmed: false });
      renderPage();
      expect(await screen.findByText(/choose how this pharmacy dispenses/i)).toBeInTheDocument();
      expect(screen.queryByText(/current mode/i)).toBeNull();
      expect(screen.getAllByRole("button", { name: /use this mode/i })).toHaveLength(2);
    });

    it("lists the last mode changes", async () => {
      lib.fetchModeChangeLog.mockResolvedValue([
        { id: "1", from_mode: "licensed_pharmacy", to_mode: "doctor_dispensary", changed_by: "u", changed_at: "2026-12-02T10:00:00Z" },
      ]);
      renderPage();
      expect(await screen.findByText(/02\/12\/2026: Licensed pharmacy to Doctor dispensary/i)).toBeInTheDocument();
    });
  });

  describe("Schedule K tab", () => {
    it("is hidden for a licensed pharmacy and for an unconfirmed clinic", async () => {
      renderPage();
      await screen.findByText(/current mode/i);
      expect(screen.queryByRole("tab", { name: "Schedule K" })).toBeNull();
    });

    it("is shown for a confirmed doctor dispensary and lists label numbers", async () => {
      lib.fetchDispensingMode.mockResolvedValue(confirmedDispensary);
      lib.fetchScheduleK.mockResolvedValue([
        { sale_id: "s1", sale_line_id: "l1", label_number: 41, sale_date: "2026-12-02", event_at: "", patient_name: "Asha Rao", patient_age: 34, patient_gender: "female", patient_address: null, item_name: "Amoxicillin", strength: "500 mg", form: "capsule", batch_number: "B7", qty: 10, prescriber_name_snapshot: "Dr Mehta", prescriber_address_snapshot: null, prescription_id: null },
      ]);
      renderPage();
      await openTab(/^Schedule K$/);
      await show();
      expect(await screen.findByText("Asha Rao")).toBeInTheDocument();
      expect(screen.getByText("41")).toBeInTheDocument();
      expect(screen.getByText("Dr Mehta")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /export csv/i }));
      expect(downloadCsv).toHaveBeenCalledWith(expect.stringMatching(/^schedule-k-/), expect.stringContaining("Label number"));
    });
  });

  describe("NDPS forms tab", () => {
    it("groups rows per drug, fills unavailable columns with 'Not recorded' and says which they are", async () => {
      lib.fetchNdpsForm.mockResolvedValue([
        formRow({}),
        formRow({ item_id: "i2", item_name: "Codeine", strength: null, entry_date: "2026-12-02" }),
        formRow({ entry_date: "2026-12-03" }),
      ]);
      renderPage();
      await openTab(/ndps forms/i);
      await show();
      const morphine = await screen.findByRole("region", { name: "Morphine 10 mg" });
      expect(within(morphine).getAllByRole("row")).toHaveLength(3); // header + 2 days
      expect(screen.getByRole("region", { name: "Codeine" })).toBeInTheDocument();
      expect(within(morphine).getAllByText("Not recorded").length).toBeGreaterThanOrEqual(2);
      expect(within(morphine).getAllByText(/Asha Rao \(2\)/)).toHaveLength(2);
      expect(screen.getByText(/authorised limit/i, { selector: "p" })).toBeInTheDocument();
    });

    it("shows only patient references on Form 3H and loads per patient on 3E", async () => {
      lib.fetchNdpsForm.mockResolvedValue([formRow({})]);
      renderPage();
      await openTab(/ndps forms/i);
      await show();
      await screen.findByRole("region", { name: "Morphine 10 mg" });
      fireEvent.change(screen.getByRole("combobox", { name: /form/i }), { target: { value: "3H" } });
      await waitFor(() => expect(lib.fetchNdpsForm).toHaveBeenLastCalledWith("doc-1", "3H", expect.any(String), expect.any(String)));
      expect(await screen.findByText(/Ref abcdef12 \(2\)/)).toBeInTheDocument();
      expect(screen.queryByText(/Asha Rao/)).toBeNull();
      fireEvent.change(screen.getByRole("combobox", { name: /form/i }), { target: { value: "3E" } });
      await waitFor(() => expect(lib.fetchNdpsForm).toHaveBeenLastCalledWith("doc-1", "3E", expect.any(String), expect.any(String)));
    });
  });

  describe("Day close tab", () => {
    const past = "2020-01-05";
    const loadPast = async () => {
      lib.fetchDayCloseStatus.mockResolvedValue([dayRow(past), dayRow(past, "open", "i2", "Codeine"), dayRow("2020-01-04", "closed")]);
      renderPage();
      await show();
    };

    it("counts past open days in the tab label and highlights them", async () => {
      await loadPast();
      expect(await screen.findByRole("tab", { name: "Day close (1 open)" })).toBeInTheDocument();
      await openTab(/day close/i);
      expect(await screen.findByText("Open, overdue")).toBeInTheDocument();
      expect(screen.getByText("Closed")).toBeInTheDocument();
    });

    it("closes a day after confirmation and refreshes the status", async () => {
      await loadPast();
      await openTab(/day close/i);
      fireEvent.click(await screen.findByRole("button", { name: /close this day/i }));
      const dialog = await screen.findByRole("dialog");
      expect(lib.closeNdpsDay).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("button", { name: "Close day" }));
      await waitFor(() => expect(lib.closeNdpsDay).toHaveBeenCalledWith("doc-1", past));
      await waitFor(() => expect(lib.fetchDayCloseStatus).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(/closed 05\/01\/2020/i)).toBeInTheDocument();
    });

    it("maps database error codes to plain text", async () => {
      await loadPast();
      lib.closeNdpsDay.mockRejectedValue(new Error("ALREADY_CLOSED"));
      await openTab(/day close/i);
      fireEvent.click(await screen.findByRole("button", { name: /close this day/i }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close day" }));
      expect(await screen.findByText("That day is already closed.")).toBeInTheDocument();
    });

    it("hides the Close button from view-only staff", async () => {
      profileState.isStaff = true;
      profileState.can = (k) => k === "pharmacy.view";
      await loadPast();
      await openTab(/day close/i);
      await screen.findByText("Open, overdue");
      expect(screen.queryByRole("button", { name: /close this day/i })).toBeNull();
    });
  });

  it("prints with a header naming the clinic, licence and register, and exports H1 CSV", async () => {
    lib.fetchH1Register.mockResolvedValue([
      { sale_id: "s", event_at: "2026-12-01T05:00:00Z", direction: "dispensed", prescriber_name_snapshot: "Dr A", prescriber_address_snapshot: null, patient_id: null, item_id: "i", item_name: "Alprazolam", qty: 3, doctor_id: "doc-1" },
    ]);
    renderPage();
    await show();
    await screen.findByText("Alprazolam");
    const header = screen.getByTestId("print-header");
    expect(header).toHaveTextContent("Sunrise Clinic");
    await waitFor(() => expect(header).toHaveTextContent("KA-123"));
    expect(header).toHaveTextContent("Schedule H1 register");
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(window.print).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /export csv/i }));
    expect(downloadCsv).toHaveBeenCalledWith(expect.stringMatching(/^schedule-h1-/), expect.stringContaining("Alprazolam"));
  });
});
