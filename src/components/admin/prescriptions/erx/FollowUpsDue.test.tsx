/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mockDb = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mockDb.current.client;
  },
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const m = vi.hoisted(() => ({
  erx: true,
  fetch: vi.fn(),
  can: true,
  denied: [] as string[],
  multi: false,
  role: "owner",
  myPr: null as string | null,
  prLoading: false,
}));

vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: m.erx, loading: false }) }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr. Test", clinic_name: "Test Clinic" };
  const can = (k: string) => m.can && !m.denied.includes(k);
  return { useProfile: () => ({ profile, isStaff: false, role: m.role, myPractitionerId: m.myPr, can }) };
});
vi.mock("@/hooks/usePractitioners", () => {
  const byId = (id: string) => (id === "pr1" ? { display_name: "Dr. Rao" } : undefined);
  return {
    usePractitioners: () => ({
      isMulti: m.multi, active: [], bookable: [], practitioners: [], loading: m.prLoading, byId,
    }),
  };
});
vi.mock("@/lib/rx/followups", async (orig) => ({ ...(await orig<typeof import("@/lib/rx/followups")>()), fetchFollowupsDue: m.fetch }));

import FollowUpsDue from "./FollowUpsDue";
import PrescriptionsPage from "@/components/admin/PrescriptionsPage";
import { createTableMock } from "@/test/tableMock";

const row = (o: Record<string, unknown> = {}) => ({
  prescription_id: "rx1", patient_id: "p1", patient_name: "Asha", phone: "9876543210",
  follow_up_date: "2026-12-30", follow_up_instructions: "Review BP", practitioner_id: "pr1",
  rx_date: "2026-12-20", already_booked: false, ...o,
});

const ok = (rows: unknown[], truncated = false) => ({ rows, truncated });

// The section starts closed; most tests look at its rows, so they open it first (`open: false` keeps it closed).
const renderPanel = (props: Record<string, unknown> = {}, open = true) => {
  const view = render(<MemoryRouter><FollowUpsDue today="2026-12-25" practitionerId={null} {...props} /></MemoryRouter>);
  const trigger = screen.queryByRole("button", { name: /follow-ups due/i });
  if (open && trigger) fireEvent.click(trigger);
  return view;
};

beforeEach(() => {
  m.erx = true;
  m.can = true;
  m.denied = [];
  m.multi = false; m.role = "owner"; m.myPr = null; m.prLoading = false;
  m.fetch.mockReset();
  m.fetch.mockResolvedValue(ok([row()]));
  vi.spyOn(window, "open").mockImplementation(() => null);
});

describe("FollowUpsDue", () => {
  it("renders nothing and asks nothing with erx off", () => {
    m.erx = false;
    const { container } = renderPanel();
    expect(container).toBeEmptyDOMElement();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("renders nothing without prescriptions.view", () => {
    m.can = false;
    const { container } = renderPanel();
    expect(container).toBeEmptyDOMElement();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("starts closed and shows the rows once opened", async () => {
    renderPanel({}, false);
    const trigger = await screen.findByRole("button", { name: /follow-ups due/i });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Asha")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(await screen.findByText("Asha")).toBeInTheDocument();
  });

  it("asks for the default window and lists the row", async () => {
    renderPanel({ practitionerId: "pr1" });
    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(m.fetch).toHaveBeenCalledWith({ from: "2026-12-11", to: "2027-01-01", today: "2026-12-25", practitionerId: "pr1" });
    expect(screen.getByText("30/12/2026")).toBeInTheDocument();
    expect(screen.getByText(/Dr\. Rao/)).toBeInTheDocument();
    expect(screen.getByText("Review BP")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open patient asha/i })).toHaveAttribute("href", "/admin/patients/p1");
  });

  it("gives the name, date and doctor their own line on a phone, side by side from sm up", async () => {
    renderPanel();
    const block = (await screen.findByText("Asha")).parentElement as HTMLElement;
    expect(block).toContainElement(screen.getByText("30/12/2026"));
    expect(block).toContainElement(screen.getByText(/Dr\. Rao/));
    expect(block).toHaveClass("basis-full", "sm:basis-0", "flex-1", "min-w-0");
  });

  it("switches to the 30 day window", async () => {
    renderPanel();
    await screen.findByText("Asha");
    fireEvent.click(screen.getByRole("button", { name: /next 30 days/i }));
    await waitFor(() => expect(m.fetch).toHaveBeenLastCalledWith({ from: "2026-12-11", to: "2027-01-24", today: "2026-12-25", practitionerId: null }));
  });

  it("marks an overdue date in red and an already booked row", async () => {
    m.fetch.mockResolvedValue(ok([row({ follow_up_date: "2026-12-20", already_booked: true })]));
    renderPanel();
    const label = await screen.findByText("Overdue");
    expect(label.closest("p")).toHaveClass("text-destructive");
    expect(screen.getByText("Already booked")).toBeInTheDocument();
  });

  it("does not mark a row due today or later as overdue", async () => {
    m.fetch.mockResolvedValue(ok([
      row({ prescription_id: "a", patient_name: "Today", follow_up_date: "2026-12-25" }),
      row({ prescription_id: "b", patient_name: "Later", follow_up_date: "2026-12-28" }),
    ]));
    renderPanel();
    await screen.findByText("Today");
    expect(screen.queryByText("Overdue")).not.toBeInTheDocument();
    expect(screen.getByText("25/12/2026").closest("p")).not.toHaveClass("text-destructive");
  });

  it("says when the list is cut off at the limit", async () => {
    m.fetch.mockResolvedValue(ok([row()], true));
    renderPanel();
    expect(await screen.findByText(/choose a doctor to narrow the list/i)).toBeInTheDocument();
    expect(screen.getByText("Follow-ups due (1+)")).toBeInTheDocument();
  });

  it("keeps the rows on screen while the list reloads", async () => {
    let release: (v: unknown) => void = () => {};
    const { rerender } = renderPanel({ refreshKey: 1 });
    await screen.findByText("Asha");
    m.fetch.mockReturnValueOnce(new Promise((r) => { release = r; }));
    rerender(<MemoryRouter><FollowUpsDue today="2026-12-25" practitionerId={null} refreshKey={2} /></MemoryRouter>);
    await waitFor(() => expect(m.fetch).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Asha")).toBeInTheDocument();
    expect(screen.queryByText(/loading follow-ups/i)).not.toBeInTheDocument();
    release(ok([row({ patient_name: "Bina" })]));
    expect(await screen.findByText("Bina")).toBeInTheDocument();
  });

  it("hides Open patient and explains the disabled reminder without patients.view", async () => {
    m.denied = ["patients.view"];
    m.fetch.mockResolvedValue(ok([row({ phone: null })]));
    renderPanel();
    const btn = await screen.findByRole("button", { name: /remind asha on whatsapp/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "You do not have access to patient phone numbers");
    expect(screen.queryByRole("link", { name: /open patient/i })).not.toBeInTheDocument();
  });

  it("keeps the reminder available on an already booked row", async () => {
    m.fetch.mockResolvedValue(ok([row({ already_booked: true })]));
    renderPanel();
    expect(await screen.findByRole("button", { name: /remind asha on whatsapp/i })).toBeEnabled();
  });

  it("opens a prefilled chat only on click, with no clinical text", async () => {
    renderPanel();
    const btn = await screen.findByRole("button", { name: /remind asha on whatsapp/i });
    expect(window.open).not.toHaveBeenCalled();
    fireEvent.click(btn);
    expect(window.open).toHaveBeenCalledTimes(1);
    const [url, target] = (window.open as unknown as { mock: { calls: string[][] } }).mock.calls[0];
    expect(url).toContain("https://wa.me/919876543210?text=");
    const text = decodeURIComponent(url.split("text=")[1]);
    expect(text).toContain("Hello Asha");
    expect(text).toContain("Test Clinic");
    expect(text).toContain("Dr. Rao");
    expect(text).toContain("30/12/2026");
    expect(text).not.toContain("Review BP");
    expect(target).toBe("_blank");
  });

  it("does not name the owner as the doctor when the row's doctor is unknown in a multi-doctor clinic", async () => {
    m.multi = true;
    m.fetch.mockResolvedValue(ok([row({ practitioner_id: "ghost" })]));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /remind asha on whatsapp/i }));
    const [url] = (window.open as unknown as { mock: { calls: string[][] } }).mock.calls[0];
    const text = decodeURIComponent(url.split("text=")[1]);
    expect(text).toContain("with the doctor");
    expect(text).not.toContain("Dr. Test");
  });

  it("does not name the owner while the doctors are still loading", async () => {
    m.prLoading = true;
    m.fetch.mockResolvedValue(ok([row({ practitioner_id: null })]));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /remind asha on whatsapp/i }));
    const [url] = (window.open as unknown as { mock: { calls: string[][] } }).mock.calls[0];
    expect(decodeURIComponent(url.split("text=")[1])).not.toContain("Dr. Test");
  });

  it("names the owner in a single-doctor clinic when the row has no doctor", async () => {
    m.fetch.mockResolvedValue(ok([row({ practitioner_id: null })]));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /remind asha on whatsapp/i }));
    const [url] = (window.open as unknown as { mock: { calls: string[][] } }).mock.calls[0];
    expect(decodeURIComponent(url.split("text=")[1])).toContain("Dr. Test");
  });

  it("disables the reminder without a phone", async () => {
    m.fetch.mockResolvedValue(ok([row({ phone: null })]));
    renderPanel();
    expect(await screen.findByRole("button", { name: /remind asha on whatsapp/i })).toBeDisabled();
  });

  it("says so when the read fails, and retries", async () => {
    m.fetch.mockRejectedValueOnce(new Error("x"));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
    expect(screen.queryByText(/no follow-ups due/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Asha")).toBeInTheDocument();
  });

  it("shows an empty message when nothing is due", async () => {
    m.fetch.mockResolvedValue(ok([]));
    renderPanel();
    expect(await screen.findByText(/no follow-ups due/i)).toBeInTheDocument();
  });

  it("reloads when the refresh signal changes", async () => {
    const { rerender } = renderPanel({ refreshKey: 1 });
    await screen.findByText("Asha");
    rerender(<MemoryRouter><FollowUpsDue today="2026-12-25" practitionerId={null} refreshKey={2} /></MemoryRouter>);
    await waitFor(() => expect(m.fetch).toHaveBeenCalledTimes(2));
  });
});

describe("PrescriptionsPage wiring", () => {
  const renderPage = () => render(<MemoryRouter><PrescriptionsPage /></MemoryRouter>);
  beforeEach(() => {
    mockDb.current = createTableMock();
    mockDb.current.tables.prescriptions = () => ({ data: [], count: 0, error: null });
  });

  it("shows the panel with erx on, and does not read again for a search", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /follow-ups due/i }));
    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(screen.getByText(/Follow-ups due/)).toBeInTheDocument();
    const before = m.fetch.mock.calls.length;
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "asha" } });
    await new Promise((r) => setTimeout(r, 700));
    expect(m.fetch.mock.calls.length).toBe(before);
    expect(screen.getByText("Asha")).toBeInTheDocument();
  });

  it("gives a doctor login's own doctor to the panel", async () => {
    m.multi = true; m.role = "doctor"; m.myPr = "pr1";
    renderPage();
    await waitFor(() => expect(m.fetch).toHaveBeenCalledWith(expect.objectContaining({ practitionerId: "pr1" })));
  });

  it("has no panel and reads nothing with erx off", async () => {
    m.erx = false;
    renderPage();
    await screen.findByPlaceholderText(/search/i);
    expect(screen.queryByText(/Follow-ups due/)).not.toBeInTheDocument();
    expect(m.fetch).not.toHaveBeenCalled();
  });
});
