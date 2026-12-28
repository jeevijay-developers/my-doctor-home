import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import ReviewsManagePage from "./ReviewsManagePage";
import { openSelect, pickOption } from "@/test/selectHelpers";
import { clearAdminCaches } from "@/lib/adminQuery";

const m = vi.hoisted(() => ({ isMulti: false, rows: [] as unknown[] }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "doc-1" }, can: () => true }) }));
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({
    isMulti: m.isMulti,
    active: [{ id: "pa", display_name: "Asha Rao" }, { id: "pb", display_name: "Vikram Shah" }],
    byId: (id: string) => (id === "pa" ? { id, display_name: "Asha Rao" } : id === "pb" ? { id, display_name: "Vikram Shah" } : undefined),
  }),
}));
// A thenable query builder: .eq / .is filter m.rows (doctor_id is ignored, every row belongs to
// doc-1), order/range/limit pass through, and awaiting it resolves to the filtered page with a count.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => {
        const filters: ((r: Record<string, unknown>) => boolean)[] = [];
        const chain: Record<string, unknown> = {};
        chain.eq = (col: string, v: unknown) => { if (col !== "doctor_id") filters.push((r) => r[col] === v); return chain; };
        chain.is = (col: string, v: unknown) => { filters.push((r) => (r[col] ?? null) === v); return chain; };
        for (const k of ["order", "range", "limit"]) chain[k] = () => chain;
        chain.then = (resolve: (v: unknown) => void) => {
          const data = (m.rows as Record<string, unknown>[]).filter((r) => filters.every((f) => f(r)));
          resolve({ data, count: data.length, error: null });
        };
        return chain;
      },
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
    }),
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const rv = (id: string, name: string, rating: number, practitioner_id: string | null) => ({
  id, patient_name: name, rating, review_text: null, is_pinned: false, is_verified: false, is_visible: true,
  created_at: "2026-10-01T10:00:00Z", practitioner_id,
});

describe("ReviewsManagePage", () => {
  beforeEach(() => {
    // The review summary is cached per clinic at module level; start each test from the server.
    clearAdminCaches();
    m.rows = [rv("1", "Meera", 5, "pa"), rv("2", "Ravi", 3, "pb"), rv("3", "Sunita", 1, null)];
  });

  it("single-doctor clinics get no filter and no doctor names", async () => {
    m.isMulti = false;
    render(<ReviewsManagePage />);
    await screen.findAllByText("Meera");
    expect(screen.queryByLabelText(/filter by doctor/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Asha Rao")).not.toBeInTheDocument();
    expect(screen.getByText("3.0")).toBeInTheDocument();
  });

  it("multi clinics show the doctor per review and filter list and average", async () => {
    m.isMulti = true;
    render(<ReviewsManagePage />);
    await screen.findAllByText("Meera");
    expect(screen.getAllByText("Asha Rao").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Clinic").length).toBeGreaterThan(0);
    const filter = screen.getByLabelText(/filter by doctor/i);
    await pickOption(filter, "Vikram Shah");
    await waitFor(() => expect(screen.queryAllByText("Meera")).toHaveLength(0));
    expect(screen.getAllByText("Ravi").length).toBeGreaterThan(0);
    expect(screen.getByText("3.0")).toBeInTheDocument(); // Ravi alone
    await pickOption(filter, "Asha Rao");
    await waitFor(() => expect(screen.getByText("5.0")).toBeInTheDocument());
    await pickOption(filter, "Clinic-level");
    await waitFor(() => expect(screen.getByText("1.0")).toBeInTheDocument());
    expect(within(document.body).queryAllByText("Meera")).toHaveLength(0);
  });

  it("a filter with no reviews says so for that filter, not the global empty text", async () => {
    m.isMulti = true;
    m.rows = [rv("1", "Meera", 5, "pa")];
    render(<ReviewsManagePage />);
    await screen.findAllByText("Meera");
    const filter = screen.getByLabelText(/filter by doctor/i);
    await pickOption(filter, "Vikram Shah");
    expect(await screen.findByText("No reviews for this doctor yet")).toBeInTheDocument();
    await pickOption(filter, "Clinic-level");
    expect(await screen.findByText("No clinic-level reviews yet")).toBeInTheDocument();
    expect(screen.queryByText("No reviews yet")).not.toBeInTheDocument();
  });

  it("lists a no-longer-active doctor in the filter when a review references them", async () => {
    m.isMulti = true;
    m.rows = [rv("1", "Meera", 5, "pold")];
    render(<ReviewsManagePage />);
    await screen.findAllByText("Meera");
    openSelect(screen.getByLabelText(/filter by doctor/i));
    expect(await screen.findByRole("option", { name: /no longer active/ })).toBeInTheDocument();
  });
});
