import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SuperAdminAccessProvider, buildSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import SAKnowledge from "./SAKnowledge";

const h = vi.hoisted(() => ({ rpc: vi.fn(), row: {} as Record<string, unknown> }));

// A chainable stand-in: every query method returns itself; awaiting it gives the table's rows.
vi.mock("@/integrations/supabase/client", () => {
  const rows = (t: string) =>
    t === "kb_recommendations" ? [h.row]
      : t === "kb_sources" ? [{ code: "who_eeml", title: "Zzkb list", licence: "L", attribution: "A" }]
      : [];
  const chain = (t: string) => {
    let single = false;
    const q: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => ok({ data: single ? (rows(t)[0] ?? null) : rows(t), error: null, count: rows(t).length }),
    };
    for (const m of ["select", "eq", "not", "is", "gt", "ilike", "order", "range", "limit"]) q[m] = () => q;
    q.maybeSingle = () => { single = true; return q; };
    return q;
  };
  return { supabase: { from: chain, rpc: h.rpc } };
});

const row = (over: Record<string, unknown> = {}) => ({
  id: "r1", medicine: "Zzkbcillin", condition_id: "c1", source: "who_eeml", release: "zz", version: 3, is_active: true, enabled: false,
  reviewed_on: null, reviewed_by: null, reviewer_schedule: "unchecked", drug_id: null, india_note: null, citation: null,
  children_list: false, kb_conditions: { label: "Zzkbitis", icd11_code: null }, ...over,
});

const show = (owner: boolean) =>
  render(
    <SuperAdminAccessProvider value={buildSuperAdminAccess(owner, { "flags.view": true })}>
      <SAKnowledge />
    </SuperAdminAccessProvider>,
  );
const openRow = async () => {
  fireEvent.click((await screen.findAllByRole("button", { name: "Open Zzkbcillin for Zzkbitis" }))[0]);
  return screen.findByRole("button", { name: "Approve this row" });
};

beforeEach(() => {
  h.row = row();
  h.rpc.mockReset().mockImplementation(async (fn: string) => ({ data: fn === "kb_coverage" ? { days: 90, total: 10, matched: 4 } : { ok: true }, error: null }));
});

describe("SAKnowledge", () => {
  it("lists rows and shows coverage as numbers only", async () => {
    show(true);
    expect((await screen.findAllByText("Zzkbcillin")).length).toBeGreaterThan(0);
    expect(await screen.findByText(/4 of 10 prescriptions/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /approve all|enable all/i })).not.toBeInTheDocument();
  });
  it("lets a team member look but not change", async () => {
    show(false);
    expect(screen.getByRole("switch", { name: "Show suggestions to clinics" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add a row" })).not.toBeInTheDocument();
    expect(await openRow()).toBeDisabled();
  });
  it("approves only with a saved schedule, a name and the tick, and sends the version seen", async () => {
    h.row = row({ reviewer_schedule: "h" });
    show(true);
    const approve = await openRow();
    expect(approve).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: " Zz " } });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "I checked this row against the source" }));
    expect(approve).toBeEnabled();
    fireEvent.click(approve);
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("kb_approve_recommendation", expect.objectContaining({ _id: "r1", _reviewer: "Zz", _version: 3 })));
  });
  it("cannot approve while the schedule is unchecked, or switch on an unapproved row", async () => {
    show(true);
    const approve = await openRow();
    fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: "Zz" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "I checked this row against the source" }));
    expect(approve).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Shown to clinics" })).toBeDisabled();
  });
  it("shows a refusal from the database in words", async () => {
    h.row = row({ reviewer_schedule: "h" });
    h.rpc.mockImplementation(async (fn: string) => (fn === "kb_approve_recommendation" ? { data: null, error: { message: "STALE" } } : { data: null, error: null }));
    show(true);
    await openRow();
    fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: "Zz" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "I checked this row against the source" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve this row" }));
    expect(await screen.findByText(/changed since you opened it/)).toBeInTheDocument();
  });
});
