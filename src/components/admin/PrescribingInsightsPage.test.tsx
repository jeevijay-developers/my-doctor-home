/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const m = vi.hoisted(() => ({
  erx: true,
  erxLoading: false,
  fetch: vi.fn(),
  multi: false,
  role: "owner",
  isStaff: false,
  canView: true,
}));

vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: m.erx, loading: m.erxLoading }) }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doc-1" }, isStaff: m.isStaff, role: m.role, can: (k: string) => (k === "prescriptions.view" ? m.canView : true) }),
}));
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: m.multi, active: [], bookable: [], practitioners: [], loading: false, byId: () => undefined }),
}));
// The Radix doctor picker is covered by its own tests; a native select keeps this file about the page.
vi.mock("@/components/admin/PractitionerSelect", () => ({
  ALL_DOCTORS: "all",
  default: ({ value, onChange }: { value: string | null; onChange: (v: string) => void }) => (
    <select aria-label="Doctor" value={value ?? "all"} onChange={(e) => onChange(e.target.value)}>
      <option value="all">All doctors</option>
      <option value="pr1">Dr. Rao</option>
    </select>
  ),
}));
vi.mock("@/lib/rx/insights", async (orig) => ({ ...(await orig<typeof import("@/lib/rx/insights")>()), fetchInsights: m.fetch }));

import PrescribingInsightsPage from "./PrescribingInsightsPage";

const data = (o: Record<string, unknown> = {}) => ({
  range: { from: "2026-11-26", to: "2026-12-25" },
  totals: { prescriptions: 12, lines: 30, patients: 9 },
  topDiagnoses: [{ diagnosis: "viral fever", count: 4 }, { diagnosis: "acidity", count: 2 }],
  topMedicines: [
    { name: "Dolo", strength: "650 mg", generic: "Paracetamol", uses: 7 },
    { name: "Pan", strength: null, generic: null, uses: 2 },
  ],
  genericShare: 0.4,
  byMonth: [{ month: "2026-11", prescriptions: 5, lines: 12 }, { month: "2026-12", prescriptions: 7, lines: 18 }],
  antibacterial: { lines: 3, share: 0.15 },
  controlled: { lines: 1 },
  unusual: [],
  ...o,
});
const ok = (o: Record<string, unknown> = {}) => ({ ok: true, data: data(o) });

const renderPage = () => render(<MemoryRouter><PrescribingInsightsPage today="2026-12-25" /></MemoryRouter>);

beforeEach(() => {
  m.erx = true; m.erxLoading = false; m.multi = false; m.role = "owner"; m.isStaff = false; m.canView = true;
  m.fetch.mockReset();
  m.fetch.mockResolvedValue(ok());
});

describe("PrescribingInsightsPage", () => {
  it("tells a login without View Prescriptions so, and asks nothing", async () => {
    m.role = "staff"; m.isStaff = true; m.canView = false;
    renderPage();
    expect(await screen.findByText(/also need the View Prescriptions permission/i)).toBeInTheDocument();
    expect(m.fetch).not.toHaveBeenCalled();
    expect(screen.queryByText("Prescriptions 0")).not.toBeInTheDocument();
  });

  it("says which dates are covered and that the edge months are partial", async () => {
    renderPage();
    expect(await screen.findByText(/Covers 2026-11-26 to 2026-12-25/)).toBeInTheDocument();
    expect(screen.getByText(/first and last months count only the days inside/i)).toBeInTheDocument();
  });

  it("asks for the last 30 days and shows the cards, bars and monthly table", async () => {
    renderPage();
    expect(await screen.findByText("viral fever")).toBeInTheDocument();
    expect(m.fetch).toHaveBeenCalledWith({ from: "2026-11-26", to: "2026-12-25", practitionerId: null });
    const kpi = (label: string) => screen.getAllByText(label)[0].closest("div")!;
    expect(within(kpi("Prescriptions")).getByText("12")).toBeInTheDocument();
    expect(within(kpi("Medicine lines")).getByText("30")).toBeInTheDocument();
    expect(within(kpi("Patients")).getByText("9")).toBeInTheDocument();
    expect(within(kpi("Generic share")).getByText("40%")).toBeInTheDocument();
    expect(within(kpi("Antibacterial share")).getByText("15%")).toBeInTheDocument();
    expect(within(kpi("Antibacterial share")).getByText(/3 antibacterial lines.*drug list/)).toBeInTheDocument();
    expect(screen.getByText(/Dolo 650 mg/)).toBeInTheDocument();
    expect(screen.getByText(/Paracetamol/)).toBeInTheDocument();
    expect(screen.getByText("Pan")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: /by month/i });
    expect(within(table).getByText("Nov 2026")).toBeInTheDocument();
    expect(within(table).getByText("Dec 2026")).toBeInTheDocument();
  });

  it("shows a dash for a share with nothing to divide by", async () => {
    m.fetch.mockResolvedValue(ok({ genericShare: null, antibacterial: { lines: 0, share: null } }));
    renderPage();
    await screen.findByText("viral fever");
    expect(within(screen.getByText("Generic share").closest("div")!).getByText("-")).toBeInTheDocument();
  });

  it("refetches when the range changes", async () => {
    renderPage();
    await screen.findByText("viral fever");
    fireEvent.change(screen.getByLabelText(/date range/i), { target: { value: "90" } });
    await waitFor(() => expect(m.fetch).toHaveBeenLastCalledWith({ from: "2026-09-27", to: "2026-12-25", practitionerId: null }));
    fireEvent.change(screen.getByLabelText(/date range/i), { target: { value: "365" } });
    await waitFor(() => expect(m.fetch).toHaveBeenLastCalledWith({ from: "2025-12-26", to: "2026-12-25", practitionerId: null }));
  });

  it("words the unusual card as statistics, and lists a flag", async () => {
    m.fetch.mockResolvedValue(ok({ unusual: [{ metric: "antibacterial_lines", current: 6, baseline_avg: 2.5 }] }));
    renderPage();
    expect(await screen.findByText("Unusual this month")).toBeInTheDocument();
    expect(screen.getByText("These are statistical flags against your own last six months, not a judgement.")).toBeInTheDocument();
    expect(screen.getByText(/Antibacterial medicines/)).toBeInTheDocument();
    expect(screen.getByText(/6 this month/)).toBeInTheDocument();
    expect(screen.getByText(/about 2\.5 a month/)).toBeInTheDocument();
  });

  it("keeps the statistics wording and says so when nothing is unusual", async () => {
    renderPage();
    await screen.findByText("viral fever");
    expect(screen.getByText("These are statistical flags against your own last six months, not a judgement.")).toBeInTheDocument();
    expect(screen.getByText("Nothing unusual this month.")).toBeInTheDocument();
  });

  it("says plainly when the caller may not see the insights", async () => {
    m.fetch.mockResolvedValue({ ok: false, error: "FORBIDDEN" });
    renderPage();
    expect(await screen.findByText(/do not have access to prescribing insights/i)).toBeInTheDocument();
    expect(screen.queryByText("Medicine lines")).not.toBeInTheDocument();
  });

  it("says when smart prescribing is off (answer from the database)", async () => {
    m.fetch.mockResolvedValue({ ok: false, error: "FEATURE_OFF" });
    renderPage();
    expect(await screen.findByText(/smart prescribing is not turned on/i)).toBeInTheDocument();
  });

  it("asks nothing and says so when smart prescribing is off for the clinic", async () => {
    m.erx = false;
    renderPage();
    expect(await screen.findByText(/smart prescribing is not turned on/i)).toBeInTheDocument();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("waits for the access check before asking", () => {
    m.erx = false; m.erxLoading = true;
    renderPage();
    expect(m.fetch).not.toHaveBeenCalled();
    expect(screen.queryByText(/smart prescribing is not turned on/i)).not.toBeInTheDocument();
  });

  it("offers a retry when the read fails", async () => {
    m.fetch.mockResolvedValueOnce({ ok: false, error: "FAILED" });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("viral fever")).toBeInTheDocument();
    expect(m.fetch).toHaveBeenCalledTimes(2);
  });

  it("shows the doctor filter only to the owner of a multi-doctor clinic", async () => {
    m.multi = true;
    renderPage();
    await screen.findByText("viral fever");
    fireEvent.change(screen.getByLabelText("Doctor"), { target: { value: "pr1" } });
    await waitFor(() => expect(m.fetch).toHaveBeenLastCalledWith({ from: "2026-11-26", to: "2026-12-25", practitionerId: "pr1" }));
    fireEvent.change(screen.getByLabelText("Doctor"), { target: { value: "all" } });
    await waitFor(() => expect(m.fetch).toHaveBeenLastCalledWith({ from: "2026-11-26", to: "2026-12-25", practitionerId: null }));
  });

  it.each([
    ["single-doctor owner", false, "owner", false],
    ["doctor login", true, "doctor", true],
    ["reception with the permission", true, "reception", true],
  ])("hides the doctor filter for a %s", async (_n, multi, role, isStaff) => {
    m.multi = multi; m.role = role; m.isStaff = isStaff;
    renderPage();
    await screen.findByText("viral fever");
    expect(screen.queryByLabelText("Doctor")).not.toBeInTheDocument();
    expect(m.fetch).toHaveBeenCalledWith(expect.objectContaining({ practitionerId: null }));
  });

  it("links back to the prescriptions", async () => {
    renderPage();
    await screen.findByText("viral fever");
    expect(screen.getByRole("link", { name: /back to prescriptions/i })).toHaveAttribute("href", "/admin/prescriptions");
  });
});
