import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import NewAppointmentDialog from "./NewAppointmentDialog";

const { mock, toast } = vi.hoisted(() => ({
  mock: { current: null as any },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("sonner", () => ({ toast }));
vi.mock("../PatientVitalsFields", () => ({
  default: (p: { onChange: (v: Record<string, string>) => void }) => (
    <button type="button" onClick={() => p.onChange({ age: "30", gender: "male", weight: "60" })}>fill intake</button>
  ),
}));
vi.mock("@/hooks/useSlotAvailability", () => ({ useSlotAvailability: () => ({ isFull: () => false }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createTableMock } = await vi.importActual<typeof import("@/test/tableMock")>("@/test/tableMock");
  mock.current = createTableMock();
  return { supabase: mock.current.client };
});

const inserted = () => mock.current.queries
  .filter((q: any) => q.table === "appointments")
  .flatMap((q: any) => q.ops)
  .find((op: unknown[]) => op[0] === "insert")?.[1];

const open = async () => {
  render(
    <NewAppointmentDialog
      profile={{ id: "d1", consultation_fee: 300 }} writeDisabled={false} isMulti={false} byId={() => null}
      primaryId={null} getDefaultPractitionerId={() => null} onSaved={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /new appointment/i }));
  await screen.findByText("Add Appointment", { selector: "h2" });
  fireEvent.change(screen.getByLabelText(/patient name/i), { target: { value: "Ravi Kumar" } });
  fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: "9876543210" } });
  fireEvent.click(screen.getByRole("button", { name: "fill intake" }));
};
const reason = () => screen.getByLabelText(/reason for visit/i) as HTMLInputElement;
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Add Appointment" }));

beforeEach(() => {
  for (const k of Object.keys(mock.current.tables)) delete mock.current.tables[k];
  mock.current.queries.length = 0;
  toast.error.mockReset();
});

describe("NewAppointmentDialog - reason and service", () => {
  it("saves the reason as chief_complaint and 'Consultation' as the service by default", async () => {
    await open();
    fireEvent.change(reason(), { target: { value: "  Knee pain " } });
    submit();
    await waitFor(() => expect(inserted()).toMatchObject({ chief_complaint: "Knee pain", service_name: "Consultation", amount: 300 }));
  });

  it("refuses an empty reason", async () => {
    await open();
    submit();
    expect(toast.error).toHaveBeenCalledWith("Reason for visit is required");
    expect(inserted()).toBeUndefined();
  });

  it("fills the box from a past reason chip", async () => {
    mock.current.tables.appointments = { data: [{ chief_complaint: "Dengue" }, { chief_complaint: "Dengue" }], count: 0, error: null };
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Dengue" }));
    expect(reason().value).toBe("Dengue");
  });

  it("books the chosen service at its price", async () => {
    mock.current.tables.services = { data: [{ name: "X-Ray", price: 800 }], error: null };
    await open();
    await screen.findByRole("option", { name: "X-Ray" });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "X-Ray" } });
    fireEvent.change(reason(), { target: { value: "Knee pain" } });
    submit();
    await waitFor(() => expect(inserted()).toMatchObject({ service_name: "X-Ray", amount: 800 }));
  });
});
