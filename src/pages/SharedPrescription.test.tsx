// The patient's /rx page shows the verification line when the shared prescription carries a code.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import SharedPrescription from "./SharedPrescription";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
const build = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rx/patientSchedule", async (orig) => ({ ...(await orig<typeof import("@/lib/rx/patientSchedule")>()), buildSchedule: build }));
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: vi.fn() }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") } }));

const doctor = { full_name: "Test Doctor", clinic_name: "Test Clinic", registration_number: "REG-1" };
const prescription = {
  id: "rx-1", patient_id: null, patient_name: "Asha", diagnosis: "Fever", medications: null,
  medicines: [{ name: "Paracetamol 650", dosage: "1-0-1", duration: "5 days" }],
  advice: null, diet_advice: null, lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null,
  date: "2026-12-26", patient_age: 30, patient_weight: null, patient_gender: "female", visit: null, vitals: null,
  extra: null, template_snapshot: null,
};

const openPage = () =>
  render(
    <MemoryRouter initialEntries={["/rx/token-abc"]}>
      <Routes><Route path="/rx/:token" element={<SharedPrescription />} /></Routes>
    </MemoryRouter>,
  );

describe("SharedPrescription verification line", () => {
  beforeEach(() => { rpc.mockReset(); build.mockReset(); build.mockImplementation((_m, language) => ({ language, title: "", slots: [], other: [] })); });

  it("shows the line with the code the share function returned", async () => {
    rpc.mockResolvedValue({ data: { ok: true, doctor, prescription: { ...prescription, verify_code: "ABCDEF123456" } }, error: null });
    openPage();
    expect(await screen.findByText(`Verify this prescription: ${window.location.origin}/rx-verify/ABCDEF123456`)).toBeInTheDocument();
  });

  it("shows no line when there is no code (not issued, or smart prescribing off)", async () => {
    rpc.mockResolvedValue({ data: { ok: true, doctor, prescription: { ...prescription, verify_code: null } }, error: null });
    openPage();
    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(screen.queryByText(/Verify this prescription/)).not.toBeInTheDocument();
  });

  it("shows no line for an older answer without the key", async () => {
    rpc.mockResolvedValue({ data: { ok: true, doctor, prescription }, error: null });
    openPage();
    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(screen.queryByText(/Verify this prescription/)).not.toBeInTheDocument();
  });
});

describe("SharedPrescription patient schedule", () => {
  beforeEach(() => {
    rpc.mockReset();
    build.mockReset();
    build.mockImplementation((_m, language) => ({
      language, title: "Patient schedule",
      slots: [{ key: "morning", label: "Morning", items: [{ name: "Paracetamol", amount: "1 tablet", food: "After food", days: "5 days" }] }],
      other: [],
    }));
  });

  it("prints the schedule the doctor chose, from the shared answer's extra", async () => {
    rpc.mockResolvedValue({ data: { ok: true, doctor, prescription: { ...prescription, extra: { sys_schedule: "en" } } }, error: null });
    openPage();
    expect(await screen.findByText("Paracetamol · 1 tablet · After food · 5 days")).toBeInTheDocument();
  });

  it("prints no schedule when the doctor did not choose one", async () => {
    rpc.mockResolvedValue({ data: { ok: true, doctor, prescription } , error: null });
    openPage();
    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(screen.queryByText(/After food/)).not.toBeInTheDocument();
  });
});
