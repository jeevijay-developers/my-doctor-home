import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const fetchRecordedVitals = vi.fn();
const recordAppointmentVitals = vi.fn();
vi.mock("@/lib/rx/recordVitals", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rx/recordVitals")>("@/lib/rx/recordVitals");
  return { ...actual, fetchRecordedVitals: (...a: unknown[]) => fetchRecordedVitals(...a), recordAppointmentVitals: (...a: unknown[]) => recordAppointmentVitals(...a) };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import RecordVitalsDialog from "./RecordVitalsDialog";

const setup = () => {
  const onSaved = vi.fn(); const onOpenChange = vi.fn();
  render(<RecordVitalsDialog appointmentId="a1" patientName="Asha K" open onOpenChange={onOpenChange} onSaved={onSaved} />);
  return { onSaved, onOpenChange };
};
const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: /save vitals|saving/i }) as HTMLButtonElement;

beforeEach(() => {
  fetchRecordedVitals.mockReset().mockResolvedValue(null);
  recordAppointmentVitals.mockReset();
  toast.success.mockReset(); toast.error.mockReset();
});

describe("RecordVitalsDialog", () => {
  it("starts with Save disabled and enables it once a valid value is typed", async () => {
    setup();
    await waitFor(() => expect(field(/pulse/i).disabled).toBe(false));
    expect(save().disabled).toBe(true);
    fireEvent.change(field(/pulse/i), { target: { value: "72" } });
    expect(save().disabled).toBe(false);
  });

  it("shows validation messages and keeps Save disabled", async () => {
    setup();
    await waitFor(() => expect(field(/pulse/i).disabled).toBe(false));
    fireEvent.change(field(/blood pressure/i), { target: { value: "12080" } });
    expect(screen.getByText(/must look like 120\/80/i)).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it("hints when the temperature looks like Celsius", async () => {
    setup();
    await waitFor(() => expect(field(/temperature/i).disabled).toBe(false));
    fireEvent.change(field(/temperature/i), { target: { value: "37.5" } });
    expect(screen.getByText(/looks like °C/i)).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it("loads existing values, shows last recorded time in IST, and nothing-to-save until edited", async () => {
    fetchRecordedVitals.mockResolvedValue({ pulse: 80, blood_pressure: "120/80", created_at: "2026-12-29T05:12:00Z" });
    setup();
    await waitFor(() => expect(field(/pulse/i).value).toBe("80"));
    expect(screen.getByText(/Last recorded 10:42/)).toBeTruthy();
    expect(save().disabled).toBe(true);
    fireEvent.change(field(/pulse/i), { target: { value: "" } });
    expect(save().disabled).toBe(false);
    recordAppointmentVitals.mockResolvedValue({ ok: true, row: {} });
    fireEvent.submit(save().closest("form")!);
    await waitFor(() => expect(recordAppointmentVitals).toHaveBeenCalledWith("a1", { pulse: null }));
  });

  it("saves only changed fields, toasts, notifies and closes", async () => {
    recordAppointmentVitals.mockResolvedValue({ ok: true, row: {} });
    const { onSaved, onOpenChange } = setup();
    await waitFor(() => expect(field(/pulse/i).disabled).toBe(false));
    fireEvent.change(field(/pulse/i), { target: { value: "72" } });
    fireEvent.change(field(/temperature/i), { target: { value: "98.6" } });
    fireEvent.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(recordAppointmentVitals).toHaveBeenCalledWith("a1", { pulse: 72, temperature: 98.6 });
    expect(toast.success).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not submit twice on a double click", async () => {
    let resolve!: (v: unknown) => void;
    recordAppointmentVitals.mockReturnValue(new Promise((r) => { resolve = r; }));
    setup();
    await waitFor(() => expect(field(/pulse/i).disabled).toBe(false));
    fireEvent.change(field(/pulse/i), { target: { value: "72" } });
    fireEvent.click(save()); fireEvent.click(save());
    fireEvent.submit(save().closest("form")!);
    expect(recordAppointmentVitals).toHaveBeenCalledTimes(1);
    resolve({ ok: true, row: {} });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("shows a field error from INVALID_VALUE and stays open", async () => {
    recordAppointmentVitals.mockResolvedValue({ ok: false, code: "INVALID_VALUE", field: "pulse", message: "Pulse is not a valid value. Please check it." });
    const { onSaved, onOpenChange } = setup();
    await waitFor(() => expect(field(/pulse/i).disabled).toBe(false));
    fireEvent.change(field(/pulse/i), { target: { value: "72" } });
    fireEvent.click(save());
    expect(await screen.findByText(/Pulse is not a valid value/)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    // typing again clears the server error and allows a retry
    fireEvent.change(field(/pulse/i), { target: { value: "73" } });
    expect(screen.queryByText(/not a valid value/)).toBeNull();
  });

  it.each([["FORBIDDEN", /permission/i], ["NOT_FOUND", /could not be found/i]])("shows %s as a general message", async (code, re) => {
    recordAppointmentVitals.mockResolvedValue({ ok: false, code, message: code === "FORBIDDEN" ? "You don't have permission to record vitals for this appointment." : "This appointment could not be found. It may have been removed." });
    setup();
    await waitFor(() => expect(field(/pulse/i).disabled).toBe(false));
    fireEvent.change(field(/pulse/i), { target: { value: "72" } });
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringMatching(re));
  });

  it("Esc closes", async () => {
    const { onOpenChange } = setup();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
