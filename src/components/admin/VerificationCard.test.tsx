import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import VerificationCard from "./VerificationCard";
import VerifiedBadge from "@/components/shared/VerifiedBadge";

const h = vi.hoisted(() => ({
  rpc: vi.fn(), upload: vi.fn(), refetch: vi.fn(),
  profile: {} as Record<string, unknown>, role: "owner",
}));

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => h.rpc(...a),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { note: "Number not found" } }) }) }) }),
    storage: { from: () => ({ upload: (...a: unknown[]) => h.upload(...a) }) },
  },
}));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "d1", ...h.profile }, refetch: h.refetch, role: h.role }),
}));

describe("VerificationCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.profile = { registration_number: "REG-1", verification_status: "unverified", medical_council: null };
    h.role = "owner";
    h.rpc.mockResolvedValue({ error: null });
    h.upload.mockResolvedValue({ error: null });
  });

  it("asks for the council before sending", async () => {
    render(<VerificationCard />);
    fireEvent.click(screen.getByRole("button", { name: /send for review/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/medical council/i);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("submits the council and refreshes the profile", async () => {
    render(<VerificationCard />);
    fireEvent.change(screen.getByLabelText("Medical council"), { target: { value: "Delhi Medical Council" } });
    fireEvent.click(screen.getByRole("button", { name: /send for review/i }));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("submit_verification_request", { _council: "Delhi Medical Council", _certificate_path: null }));
    expect(h.refetch).toHaveBeenCalled();
  });

  it("uploads the certificate into the doctor's own folder", async () => {
    render(<VerificationCard />);
    fireEvent.change(screen.getByLabelText("Medical council"), { target: { value: "NMC" } });
    const file = new File(["x"], "cert.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText(/registration certificate/i), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /send for review/i }));
    await waitFor(() => expect(h.rpc).toHaveBeenCalled());
    expect(h.upload.mock.calls[0][0]).toMatch(/^d1\/registration-\d+\.pdf$/);
  });

  it("hides the form while pending", () => {
    h.profile = { registration_number: "REG-1", verification_status: "pending" };
    render(<VerificationCard />);
    expect(screen.getByTestId("verification-status").textContent).toBe("Under review");
    expect(screen.queryByRole("button", { name: /send/i })).toBeNull();
  });

  it("shows the reason and allows resubmitting after a rejection", async () => {
    h.profile = { registration_number: "REG-1", verification_status: "rejected", medical_council: "NMC" };
    render(<VerificationCard />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Number not found/);
    expect(screen.getByRole("button", { name: /send again/i })).toBeTruthy();
  });

  it("renders nothing for staff logins", () => {
    h.role = "staff";
    const { container } = render(<VerificationCard />);
    expect(container.firstChild).toBeNull();
  });
});

describe("VerifiedBadge", () => {
  it("shows only for verified", () => {
    const { rerender } = render(<VerifiedBadge status="verified" />);
    expect(screen.getByTestId("verified-badge").textContent).toBe("Registration verified by Doctylia");
    for (const s of ["pending", "rejected", "unverified", null, undefined]) {
      rerender(<VerifiedBadge status={s} />);
      expect(screen.queryByTestId("verified-badge")).toBeNull();
    }
  });
});
