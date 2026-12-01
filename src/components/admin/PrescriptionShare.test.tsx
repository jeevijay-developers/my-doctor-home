import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PrescriptionShare from "./PrescriptionShare";
import { createTableMock } from "@/test/tableMock";
import { toast } from "sonner";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

const props = { prescriptionId: "rx1", patientName: "Asha", patientPhone: "98765 43210", doctorName: "Rao" };
const TOKEN = "t".repeat(64);

describe("PrescriptionShare", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current = createTableMock();
    mock.current.tables.prescription_shares = { data: null };
    mock.current.rpcs.create_prescription_share = () => ({ data: { token: TOKEN }, error: null });
  });

  it("creates a link and sends the prescription_ready template from the business number", async () => {
    mock.current.invoke.mockResolvedValue({ data: { ok: true, status: "sent" }, error: null });
    const open = vi.spyOn(window, "open");
    render(<PrescriptionShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /share on whatsapp/i }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prescription link sent to the patient on WhatsApp"));
    expect(mock.current.rpc).toHaveBeenCalledWith("create_prescription_share", { _prescription_id: "rx1" });
    expect(mock.current.invoke).toHaveBeenCalledWith("send-whatsapp-notification", {
      body: { template_name: "prescription_ready", prescription_id: "rx1", share_token: TOKEN },
    });
    expect(open).not.toHaveBeenCalled();
  });

  it("offers the prefilled wa.me chat when the automatic send fails", async () => {
    mock.current.invoke.mockResolvedValue({ data: { ok: false, status: "failed", error: "Template not approved" }, error: null });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<PrescriptionShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /share on whatsapp/i }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    const [text, opts] = vi.mocked(toast.warning).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
    expect(text).toContain("Template not approved");
    opts.action.onClick();
    const url = open.mock.calls[0][0] as string;
    expect(url).toContain("https://wa.me/919876543210?text=");
    expect(decodeURIComponent(url)).toContain(`/rx/${TOKEN}`);
  });

  it("says so in test mode instead of claiming the patient got it", async () => {
    mock.current.invoke.mockResolvedValue({ data: { ok: true, status: "simulated" }, error: null });
    render(<PrescriptionShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /share on whatsapp/i }));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("sends nothing when the link can't be created", async () => {
    mock.current.rpcs.create_prescription_share = () => ({ data: null, error: { message: "NOT_ALLOWED" } });
    render(<PrescriptionShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /share on whatsapp/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You don't have access to this prescription."));
    expect(mock.current.invoke).not.toHaveBeenCalled();
  });

  it("warns when the patient has no usable phone number", () => {
    render(<PrescriptionShare {...props} patientPhone={null} />);
    expect(screen.getByText(/No valid phone saved/)).toBeInTheDocument();
  });
});
