import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import RxVerify from "./RxVerify";

const doctor = { name: "Ravi Owner", registration_number: "REG-1", qualifications: "MBBS", clinic_name: "Owner Clinic" };
const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/rx-verify/ABCDEF123456"]}>
      <Routes><Route path="/rx-verify/:code" element={<RxVerify />} /></Routes>
    </MemoryRouter>,
  );

describe("RxVerify", () => {
  beforeEach(() => { rpc.mockReset(); });

  it("shows a loading state first", () => {
    rpc.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText(/Checking the code/)).toBeInTheDocument();
  });

  it("shows a genuine prescription with the doctor, registration, clinic and date", async () => {
    rpc.mockResolvedValue({ data: { ok: true, status: "issued", issued_on: "2026-12-20", version: 1, doctor }, error: null });
    renderPage();
    expect(await screen.findByText("This prescription is genuine")).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("verify_prescription", { _code: "ABCDEF123456" });
    expect(screen.getByText(/Dr\. Ravi Owner/)).toBeInTheDocument();
    expect(screen.getByText("REG-1")).toBeInTheDocument();
    expect(screen.getByText("Owner Clinic")).toBeInTheDocument();
    expect(screen.getByText("20/12/2026")).toBeInTheDocument();
    expect(screen.queryByText(/amended/i)).not.toBeInTheDocument();
  });

  it("notes an amendment", async () => {
    rpc.mockResolvedValue({ data: { ok: true, status: "amended", issued_on: "2026-12-20", version: 2, doctor }, error: null });
    renderPage();
    expect(await screen.findByText(/was amended after it was issued/)).toBeInTheDocument();
  });

  it.each([
    ["not ok", { data: { ok: false }, error: null }],
    ["an error", { data: null, error: { message: "boom" } }],
  ])("says it could not verify on %s, never why", async (_n, res) => {
    rpc.mockResolvedValue(res);
    renderPage();
    expect(await screen.findByText("We could not verify this code")).toBeInTheDocument();
    expect(screen.queryByText("This prescription is genuine")).not.toBeInTheDocument();
  });

  it("says it could not verify when the request throws", async () => {
    rpc.mockRejectedValue(new Error("network"));
    renderPage();
    expect(await screen.findByText("We could not verify this code")).toBeInTheDocument();
  });

  it("renders no patient information and sets noindex", async () => {
    rpc.mockResolvedValue({ data: { ok: true, status: "issued", issued_on: "2026-12-20", doctor, patient_name: "Secret Patient" }, error: null });
    renderPage();
    await screen.findByText("This prescription is genuine");
    expect(screen.queryByText(/Secret Patient/)).not.toBeInTheDocument();
    await waitFor(() => expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toContain("noindex"));
  });

  it("offers Try again on failure, repeating the request with the same neutral message", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "network" } });
    renderPage();
    await screen.findByText("We could not verify this code");
    rpc.mockResolvedValueOnce({ data: { ok: true, status: "issued", issued_on: "2026-12-20", doctor }, error: null });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This prescription is genuine")).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
