import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SADoctorLimitCard from "./SADoctorLimitCard";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

const PLAN = { enabled: true, has_feature: true, seat_limit: 15, seats_used: 3, included_in_plan: true, doctor_limit_source: "plan" };
const OVERRIDE = { ...PLAN, seat_limit: 40, doctor_limit_source: "override" };
const setCalls = () => mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "set_clinic_doctor_limit");

describe("SADoctorLimitCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current = createTableMock();
    mock.current.rpcs.get_clinic_doctor_access = () => ({ data: PLAN, error: null });
    mock.current.rpcs.set_clinic_doctor_limit = () => ({ data: { ok: true, seat_limit: 40 }, error: null });
  });

  it("shows the limit, its source (plan default), eligibility and doctors in use", async () => {
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    expect(await screen.findByTestId("doctor-limit")).toHaveTextContent("15");
    expect(screen.getByTestId("doctor-limit-source")).toHaveTextContent("Plan default");
    expect(screen.getByTestId("doctors-in-use")).toHaveTextContent("3");
    expect(screen.getByText(/eligible: included in the clinic's plan/i)).toBeInTheDocument();
    expect(screen.getByText(/multiple doctors is on/i)).toBeInTheDocument();
    expect(mock.current.rpc).toHaveBeenCalledWith("get_clinic_doctor_access", { _doctor_id: "d1" });
    expect(document.body.textContent).not.toMatch(/extra seats|grant/i);
  });

  it("shows a clinic override, pre-fills it and enables 'Use the plan default'", async () => {
    mock.current.rpcs.get_clinic_doctor_access = () => ({ data: OVERRIDE, error: null });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    expect(await screen.findByTestId("doctor-limit-source")).toHaveTextContent("Clinic override");
    expect(screen.getByLabelText(/maximum doctors for this clinic/i)).toHaveValue(40);
    expect(screen.getByRole("button", { name: /use the plan default/i })).toBeEnabled();
  });

  it("explains a clinic whose plan does not include multiple doctors", async () => {
    mock.current.rpcs.get_clinic_doctor_access = () => ({ data: { ...PLAN, enabled: false, has_feature: false, seat_limit: 1, included_in_plan: false }, error: null });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    expect(await screen.findByText(/multiple doctors is off/i)).toBeInTheDocument();
    expect(screen.getByText(/not eligible: the clinic's plan does not include multiple doctors/i)).toBeInTheDocument();
  });

  it("sets a clinic limit after a confirmation", async () => {
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    const input = await screen.findByLabelText(/maximum doctors for this clinic/i);
    fireEvent.change(input, { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: /save limit/i }));
    expect(await screen.findByText(/set the limit to 40 doctors\?/i)).toBeInTheDocument();
    expect(setCalls()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /^confirm$/i }));
    await waitFor(() => expect(setCalls()).toHaveLength(1));
    expect(setCalls()[0][1]).toEqual({ _doctor_id: "d1", _limit: 40 });
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Doctor limit saved" })));
  });

  it("clears the override with null after a confirmation", async () => {
    mock.current.rpcs.get_clinic_doctor_access = () => ({ data: OVERRIDE, error: null });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    fireEvent.click(await screen.findByRole("button", { name: /use the plan default/i }));
    expect(await screen.findByText(/this clinic goes back to the platform maximum/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^confirm$/i }));
    await waitFor(() => expect(setCalls()).toHaveLength(1));
    expect(setCalls()[0][1]).toEqual({ _doctor_id: "d1", _limit: null });
  });

  it("cancelling the confirmation saves nothing", async () => {
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    fireEvent.change(await screen.findByLabelText(/maximum doctors for this clinic/i), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: /save limit/i }));
    fireEvent.click(await screen.findByRole("button", { name: /cancel/i }));
    expect(setCalls()).toHaveLength(0);
  });

  it.each(["0", "501", "2.5", "-3"])("rejects %s before any call", async (value) => {
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    fireEvent.change(await screen.findByLabelText(/maximum doctors for this clinic/i), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: /save limit/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/between 1 and 500/i);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(setCalls()).toHaveLength(0);
  });

  it("without plan_requests.manage there is no form", async () => {
    render(<SADoctorLimitCard doctorId="d1" canManage={false} />);
    await screen.findByTestId("doctor-limit");
    expect(screen.queryByLabelText(/maximum doctors for this clinic/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /save limit/i })).toBeNull();
  });

  it("explains a FORBIDDEN answer from the database", async () => {
    mock.current.rpcs.set_clinic_doctor_limit = () => ({ data: { ok: false, error: "FORBIDDEN" }, error: null });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    fireEvent.change(await screen.findByLabelText(/maximum doctors for this clinic/i), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: /save limit/i }));
    fireEvent.click(await screen.findByRole("button", { name: /^confirm$/i }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You are not allowed to change the doctor limit." })));
  });

  it("shows the message when the call itself fails", async () => {
    mock.current.rpcs.set_clinic_doctor_limit = () => ({ data: null, error: { message: "boom" } });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    fireEvent.change(await screen.findByLabelText(/maximum doctors for this clinic/i), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: /save limit/i }));
    fireEvent.click(await screen.findByRole("button", { name: /^confirm$/i }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "boom" })));
  });

  it("shows an inline error with retry when loading fails", async () => {
    let fail = true;
    mock.current.rpcs.get_clinic_doctor_access = () => (fail ? { data: null, error: { message: "boom" } } : { data: PLAN, error: null });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/boom/);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByTestId("doctor-limit")).toHaveTextContent("15");
  });

  it("treats a FORBIDDEN access answer as a load error", async () => {
    mock.current.rpcs.get_clinic_doctor_access = () => ({ data: { error: "FORBIDDEN" }, error: null });
    render(<SADoctorLimitCard doctorId="d1" canManage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/not allowed to view/i);
  });
});
