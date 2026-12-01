import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import ManageAppointmentHost from "./ManageAppointmentHost";
import ManageLink from "./ManageLink";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const ctx = vi.hoisted(() => ({ value: {} as any }));
vi.mock("@/contexts/DoctorContext", () => ({ useDoctorData: () => ctx.value }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/VideoConsultationCard", () => ({ default: () => <div>VIDEO-CARD</div> }));
vi.mock("@/components/doctor/AppointmentSlip", () => ({ default: () => null }));
vi.mock("@/components/doctor/PaymentSlip", () => ({ default: () => null }));

const Where = () => <span>at={useLocation().pathname}</span>;

const appt = {
  id: "a1", doctor_id: "d1", patient_name: "Ravi Kumar", patient_phone: "9876500001", service_name: "General Consultation",
  appointment_type: "online", date: "2999-05-20", time_slot: "10:00", status: "confirmed", token_number: "TK7M2QX9", amount: 500,
  reschedule_count: 0, chief_complaint: null, meeting_link: null, created_at: "2026-10-01T00:00:00Z",
};

const renderSite = (opts: { path: string; openOnMount?: boolean }) =>
  render(
    <MemoryRouter initialEntries={[opts.path]}>
      <Routes>
        <Route
          path="/dr/:slug/*"
          element={
            <ManageAppointmentHost openOnMount={opts.openOnMount}>
              <ManageLink to="/dr/asha/manage">My appointment</ManageLink>
              <Where />
            </ManageAppointmentHost>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

describe("ManageAppointmentHost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/");
    mock.current = createTableMock();
    ctx.value = { profile: { id: "d1", full_name: "Asha Rao", slug: "asha" }, settings: {}, practitioners: [] };
    mock.current.rpcs.find_my_appointments = () => ({ mode: "full", appointment: appt });
    mock.current.rpcs.get_upcoming_checkup = () => null;
  });

  it("opens the dialog from a 'My appointment' link without leaving the page", async () => {
    renderSite({ path: "/dr/asha" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "My appointment" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Find Your Appointment" })).toBeInTheDocument();
    expect(screen.getByText("at=/dr/asha")).toBeInTheDocument();
  });

  it("on /manage the dialog opens by itself, reads the token and phone from the link and removes them from the address", async () => {
    window.history.replaceState(null, "", "/dr/asha/manage#token=TK7M2QX9&phone=9876500001");
    renderSite({ path: "/dr/asha/manage", openOnMount: true });
    await screen.findByText("#TK7M2QX9");
    expect(mock.current.rpc).toHaveBeenCalledWith("find_my_appointments", { _doctor_id: "d1", _token: "TK7M2QX9", _phone: "9876500001" });
    expect(window.location.hash).toBe("");
  });

  it("closing the dialog on /manage returns to the doctor's page", async () => {
    renderSite({ path: "/dr/asha/manage", openOnMount: true });
    await screen.findByRole("dialog");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.getByText("at=/dr/asha")).toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("without a dialog (e.g. the blog) the link is an ordinary link to the manage route", () => {
    render(
      <MemoryRouter>
        <ManageLink to="/dr/asha/manage">My appointment</ManageLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "My appointment" })).toHaveAttribute("href", "/dr/asha/manage");
  });
});
