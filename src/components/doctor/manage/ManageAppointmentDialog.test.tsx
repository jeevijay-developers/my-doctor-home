import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { format, addHours } from "date-fns";
import ManageAppointmentDialog from "./ManageAppointmentDialog";
import { createTableMock } from "@/test/tableMock";
import { clinicToday } from "@/lib/queue";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const ctx = vi.hoisted(() => ({ value: {} as any }));
vi.mock("@/contexts/DoctorContext", () => ({ useDoctorData: () => ctx.value }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/VideoConsultationCard", () => ({ default: () => <div>VIDEO-CARD</div> }));
vi.mock("@/components/doctor/AppointmentSlip", () => ({ default: ({ open, time }: { open: boolean; time: string }) => (open ? <div>BOOKING-SLIP {time}</div> : null) }));
vi.mock("@/components/doctor/PaymentSlip", () => ({ default: ({ open, razorpayPaymentId }: { open: boolean; razorpayPaymentId: string }) => (open ? <div>PAYMENT-RECEIPT {razorpayPaymentId}</div> : null) }));
const pdf = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("@/lib/downloadPdfFromNode", () => ({ downloadPdfFromNode: pdf.download }));

const appt = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  doctor_id: "d1",
  patient_name: "Ravi Kumar",
  patient_phone: "9876500001",
  service_name: "General Consultation",
  appointment_type: "online",
  date: "2999-05-20",
  time_slot: "10:00",
  status: "confirmed",
  token_number: "TK7M2QX9",
  amount: 500,
  reschedule_count: 0,
  chief_complaint: null,
  meeting_link: null,
  created_at: "2026-10-01T00:00:00Z",
  ...over,
});

const full = (a = appt()) => ({ mode: "full", appointment: a });
const onOpenChange = vi.fn();

const renderDialog = (prefill?: { token?: string; phone?: string }) =>
  render(
    <MemoryRouter>
      <ManageAppointmentDialog open onOpenChange={onOpenChange} prefill={prefill} />
    </MemoryRouter>,
  );

const lookupBtn = () => screen.getByRole("button", { name: /Find My Appointment/ });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const find = async (token = "tk7m2qx9", phone = "9876500001") => {
  if (token) type("Token Number", token);
  if (phone) type("Phone Number", phone);
  await waitFor(() => expect(lookupBtn()).toBeEnabled());
  fireEvent.click(lookupBtn());
};
const lookupCall = () => mock.current.rpc.mock.calls.find((c: any[]) => c[0] === "find_my_appointments");

describe("ManageAppointmentDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current = createTableMock();
    ctx.value = {
      profile: { id: "d1", full_name: "Asha Rao", clinic_name: "Rao Clinic", slug: "asha" },
      settings: { auto_confirm: true },
      practitioners: [],
    };
    mock.current.rpcs.find_my_appointments = () => full();
    mock.current.rpcs.get_appointment_by_token = () => [appt()];
    mock.current.rpcs.get_upcoming_checkup = () => null;
  });
  afterEach(() => vi.restoreAllMocks());

  describe("token or phone", () => {
    it("is titled for finding the appointment and offers both fields", () => {
      renderDialog();
      expect(screen.getByRole("heading", { name: "Find Your Appointment" })).toBeInTheDocument();
      expect(screen.getByLabelText("Token Number")).toBeInTheDocument();
      expect(screen.getByLabelText("Phone Number")).toBeInTheDocument();
    });

    it("stays disabled until a token or a full 10-digit phone is entered", () => {
      renderDialog();
      expect(lookupBtn()).toBeDisabled();
      type("Phone Number", "98765");
      expect(lookupBtn()).toBeDisabled();
      type("Phone Number", "98765 43210");
      expect(lookupBtn()).toBeEnabled();
      type("Phone Number", "");
      expect(lookupBtn()).toBeDisabled();
      type("Token Number", "tk7m2qx9");
      expect(lookupBtn()).toBeEnabled();
    });

    it("token only: sends the upper-cased token and no phone, for this clinic", async () => {
      renderDialog();
      await find(" tk7m2qx9 ", "");
      await screen.findByText("#TK7M2QX9");
      expect(lookupCall()[1]).toEqual({ _doctor_id: "d1", _token: "TK7M2QX9", _phone: "" });
    });

    it("both: sends the token and the trimmed phone", async () => {
      renderDialog();
      await find("tk7m2qx9", " 9876500001 ");
      await screen.findByText("#TK7M2QX9");
      expect(lookupCall()[1]).toEqual({ _doctor_id: "d1", _token: "TK7M2QX9", _phone: "9876500001" });
    });

    it("phone only: shows a short masked list and asks for the token for the rest", async () => {
      mock.current.rpcs.find_my_appointments = () => ({
        mode: "list",
        appointments: [
          { patient_name: "Ravi K.", service_name: "General Consultation", appointment_type: "clinic", date: "2999-05-20", time_slot: "10:00:00", status: "confirmed", practitioner_name: null },
          { patient_name: "Ravi K.", service_name: "Follow-up", appointment_type: "clinic", date: "2999-06-01", time_slot: null, status: "pending", practitioner_name: null },
        ],
      });
      renderDialog();
      await find("", "98765 43210");
      expect(await screen.findByText("2 appointments found")).toBeInTheDocument();
      expect(lookupCall()[1]).toEqual({ _doctor_id: "d1", _token: "", _phone: "98765 43210" });
      expect(screen.getByText("General Consultation")).toBeInTheDocument();
      expect(screen.getAllByText("Patient: Ravi K.")).toHaveLength(2);
      expect(screen.getByText(/enter the token number from your booking/)).toBeInTheDocument();
      // No full view: no token, slips, queue or video from a phone alone.
      expect(screen.queryByText(/^#T/)).not.toBeInTheDocument();
      expect(screen.queryByText("Your documents")).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Find Your Appointment" })).toBeInTheDocument();
    });

    it("adding the token after a phone-only search opens the full appointment", async () => {
      mock.current.rpcs.find_my_appointments = (a: any) =>
        a._token ? full() : { mode: "list", appointments: [{ patient_name: "Ravi K.", service_name: "X", appointment_type: "clinic", date: "2999-05-20", time_slot: null, status: "confirmed", practitioner_name: null }] };
      renderDialog();
      await find("", "9876543210");
      await screen.findByText("1 appointment found");
      type("Token Number", "TK7M2QX9");
      fireEvent.click(lookupBtn());
      await screen.findByText("#TK7M2QX9");
      expect(screen.getByRole("heading", { name: "Your Appointment" })).toBeInTheDocument();
    });
  });

  describe("results and errors", () => {
    it("shows the appointment details with the date formatted", async () => {
      renderDialog();
      await find();
      expect(await screen.findByText("Ravi Kumar")).toBeInTheDocument();
      expect(screen.getByText("General Consultation")).toBeInTheDocument();
      expect(screen.getByText("Mon, 20 May 2999")).toBeInTheDocument();
      expect(screen.getByText("confirmed")).toBeInTheDocument();
    });

    it("passes the looked-up token to get_upcoming_checkup so wrong guesses count toward the lockout", async () => {
      renderDialog();
      await find();
      await screen.findByText("Ravi Kumar");
      const call = mock.current.rpc.mock.calls.find((c: any[]) => c[0] === "get_upcoming_checkup");
      expect(call[1]).toEqual({ _doctor_id: "d1", _phone: "9876500001", _token: "TK7M2QX9" });
    });

    it.each([
      ["token and phone", "tk7m2qx9", "9876500001", "No appointment found with that token and phone number."],
      ["token only", "tk7m2qx9", "", "No appointment found with that token number."],
      ["phone only", "", "9876500001", "No appointment found for that mobile number."],
    ])("tells the patient when nothing matches (%s)", async (_n, token, phone, message) => {
      mock.current.rpcs.find_my_appointments = () => ({ mode: "none" });
      renderDialog();
      await find(token, phone);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    });

    it("an older booking number alone asks for the mobile number", async () => {
      mock.current.rpcs.find_my_appointments = () => ({ mode: "needs_phone" });
      renderDialog();
      await find("T123", "");
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/older booking number.*mobile number/)));
    });

    it("locked-out lookups explain the 15 minute wait (and are not 'not found')", async () => {
      mock.current.rpcs.find_my_appointments = () => ({ data: null, error: { message: "TOO_MANY_ATTEMPTS" } });
      renderDialog();
      await find();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/15 minutes/)));
    });

    it("a network failure is not reported as 'no appointment found'", async () => {
      mock.current.rpcs.find_my_appointments = () => ({ data: null, error: { message: "fetch failed" } });
      renderDialog();
      await find();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Could not reach the server/)));
    });

    it("shows the appointment but offers no Reschedule or Cancel, whatever the status or timing", async () => {
      const soon = addHours(new Date(), 1);
      const cases = [
        appt({}),
        appt({ date: format(soon, "yyyy-MM-dd"), time_slot: format(soon, "HH:mm") }),
        appt({ reschedule_count: 2 }),
        appt({ status: "completed" }),
        appt({ status: "cancelled" }),
        appt({ status: "no_show" }),
      ];
      for (const a of cases) {
        mock.current.rpcs.find_my_appointments = () => full(a);
        const { unmount } = renderDialog();
        await find();
        await screen.findByText("Ravi Kumar");
        expect(screen.queryByRole("button", { name: /Reschedule/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Cancel/ })).not.toBeInTheDocument();
        unmount();
      }
      expect(mock.current.rpc).not.toHaveBeenCalledWith("cancel_appointment_by_token", expect.anything());
      expect(mock.current.rpc).not.toHaveBeenCalledWith("reschedule_appointment_by_token", expect.anything());
    });

    it("still shows the video card for a confirmed booking", async () => {
      renderDialog();
      await find();
      expect(await screen.findByText("VIDEO-CARD")).toBeInTheDocument();
    });
  });

  describe("opened from a booking link", () => {
    it("fills the fields and looks the appointment up once", async () => {
      renderDialog({ token: "TK7M2QX9", phone: "9876500001" });
      await screen.findByText("#TK7M2QX9");
      expect(mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "find_my_appointments")).toHaveLength(1);
      expect(lookupCall()[1]).toEqual({ _doctor_id: "d1", _token: "TK7M2QX9", _phone: "9876500001" });
    });

    it("forgets the patient's details when the dialog closes", async () => {
      const { rerender } = renderDialog({ token: "TK7M2QX9", phone: "9876500001" });
      await screen.findByText("Ravi Kumar");
      rerender(
        <MemoryRouter>
          <ManageAppointmentDialog open={false} onOpenChange={onOpenChange} />
        </MemoryRouter>,
      );
      rerender(
        <MemoryRouter>
          <ManageAppointmentDialog open onOpenChange={onOpenChange} />
        </MemoryRouter>,
      );
      expect(screen.getByRole("heading", { name: "Find Your Appointment" })).toBeInTheDocument();
      expect(screen.queryByText("Ravi Kumar")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Token Number")).toHaveValue("");
    });
  });

  describe("multi-doctor clinics", () => {
    const DR_A = { id: "p1", display_name: "Asha Rao", slug: "dr-a", bookable: true, is_primary: true, is_owner: true };
    const DR_B = { id: "p2", display_name: "Meera Shah", slug: "dr-b", bookable: true, is_primary: false, is_owner: false };

    it("names the appointment's own doctor", async () => {
      ctx.value.practitioners = [DR_A, DR_B];
      mock.current.rpcs.find_my_appointments = () => full(appt({ practitioner_id: "p2", practitioner_name: "Meera Shah" }));
      renderDialog();
      await find();
      await screen.findByText("Ravi Kumar");
      expect(screen.getByText("Doctor")).toBeInTheDocument();
      expect(screen.getByText("Dr. Meera Shah")).toBeInTheDocument();
    });

    it("a single-doctor clinic shows no doctor line", async () => {
      ctx.value.practitioners = [DR_A];
      mock.current.rpcs.find_my_appointments = () => full(appt({ practitioner_id: "p1", practitioner_name: "Asha Rao" }));
      renderDialog();
      await find();
      await screen.findByText("Ravi Kumar");
      expect(screen.queryByText("Doctor")).not.toBeInTheDocument();
    });
  });

  describe("documents and queue", () => {
    it("lets the patient view the booking slip", async () => {
      renderDialog();
      await find();
      fireEvent.click(await screen.findByRole("button", { name: "View booking slip" }));
      expect(screen.getByText("BOOKING-SLIP 10:00 AM")).toBeInTheDocument();
    });

    it("downloads the booking slip as a PDF in one tap", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderDialog();
      await find();
      await screen.findByText("Ravi Kumar");
      fireEvent.click(screen.getAllByRole("button", { name: /PDF/ })[0]);
      vi.advanceTimersByTime(400);
      expect(pdf.download).toHaveBeenCalledWith("[data-slip-print-root] .slip-card", expect.stringContaining("Appointment"));
      vi.useRealTimers();
    });

    it("offers the payment receipt only for an online payment", async () => {
      renderDialog();
      await find();
      await screen.findByText("Ravi Kumar");
      expect(screen.queryByText("Payment receipt")).not.toBeInTheDocument();
    });

    it("shows how the visit was paid and the online receipt", async () => {
      mock.current.rpcs.find_my_appointments = () =>
        full(appt({ payment_status: "paid", payment_gateway: "razorpay", gateway_payment_id: "pay_123", gateway_order_id: "order_9", paid_at: "2026-11-20T10:00:00Z" }));
      renderDialog();
      await find();
      expect(await screen.findByText("Paid online · ₹500")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "View payment receipt" }));
      expect(screen.getByText("PAYMENT-RECEIPT pay_123")).toBeInTheDocument();
    });

    it("a cancelled booking has no slip to download", async () => {
      mock.current.rpcs.find_my_appointments = () => full(appt({ status: "cancelled" }));
      renderDialog();
      await find();
      await screen.findByText("Ravi Kumar");
      expect(screen.queryByText("Booking slip")).not.toBeInTheDocument();
    });

    it("on the day, shows the live queue numbers and links to the clinic's queue screen", async () => {
      const today = appt({ appointment_type: "clinic", date: clinicToday(), time_slot: "23:59" });
      mock.current.rpcs.find_my_appointments = () => full(today);
      mock.current.rpcs.get_appointment_by_token = () => [today];
      mock.current.rpcs.get_my_queue_status = () => ({ found: true, queue_number: 7, state: "waiting", ahead: 2, now_serving: 5, avg_minutes: 10 });
      renderDialog();
      await find();
      expect(await screen.findByText("2 patients ahead of you")).toBeInTheDocument();
      expect(screen.getByText("#7")).toBeInTheDocument();
      expect(screen.getByText("#5")).toBeInTheDocument();
      expect(screen.getByText("~25 min")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /queue screen/ })).toHaveAttribute("href", "/dr/asha/queue");
    });

    it("before the day, explains when the live queue opens", async () => {
      mock.current.rpcs.find_my_appointments = () => full(appt({ appointment_type: "clinic" }));
      renderDialog();
      await find();
      expect(await screen.findByText(/The queue opens on the day of your visit/)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /queue screen/ })).not.toBeInTheDocument();
    });
  });
});
