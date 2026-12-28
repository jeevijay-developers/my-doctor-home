import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SAErxRulesCard from "./SAErxRulesCard";
import SAFlags from "./SAFlags";
import { SuperAdminAccessProvider, buildSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { createTableMock } from "@/test/tableMock";

type Mock = ReturnType<typeof createTableMock>;
const mock = vi.hoisted(() => ({ current: null as unknown as Mock }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

const rule = (over: Record<string, unknown> = {}) => ({
  id: "r1", kind: "allergy_class", name: "Penicillins", params: { label: "Penicillins", members: ["amoxicillin", "ampicillin"] }, severity: "block", source: "starter",
  enabled: false, reviewed_by: null, reviewed_on: null, notes: null, version: 1, ...over,
});
const calls = (fn: string) => mock.current.rpc.mock.calls.filter((c: unknown[]) => c[0] === fn).map((c: unknown[]) => c[1] as Record<string, unknown>);

const renderCard = (canManage = true, isOwner = true) =>
  render(
    <SuperAdminAccessProvider value={buildSuperAdminAccess(isOwner, canManage ? { "flags.manage": true } : {})}>
      <SAErxRulesCard />
    </SuperAdminAccessProvider>,
  );

describe("SAErxRulesCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current = createTableMock();
    mock.current.tables.erx_rules = {
      data: [rule(), rule({ id: "r2", name: "Done", reviewed_by: "Dr R", reviewed_on: "2026-12-20", enabled: true })],
      error: null,
    };
    const rows = () => (mock.current.tables.erx_rules as { data: Record<string, unknown>[] }).data;
    mock.current.rpcs.set_erx_rule_enabled = (a: { _id: string; _enabled: boolean }) => {
      rows().forEach((r) => { if (r.id === a._id) r.enabled = a._enabled; });
      return { data: null, error: null };
    };
    mock.current.rpcs.mark_erx_rule_reviewed = (a: { _id: string; _reviewer: string; _on: string }) => {
      rows().forEach((r) => { if (r.id === a._id) { r.reviewed_by = a._reviewer; r.reviewed_on = a._on; } });
      return { data: null, error: null };
    };
    mock.current.rpcs.upsert_erx_rule = (a: { _rule: Record<string, unknown> }) => {
      rows().push(rule({ id: "r3", ...a._rule }));
      return { data: "r3", error: null };
    };
  });

  it("shows the clinical warning, lists rules and flags unreviewed ones", async () => {
    renderCard();
    expect(screen.getByText(/rules are clinical content/i)).toBeInTheDocument();
    expect((await screen.findAllByText("Penicillins")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unreviewed").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/reviewed by dr r on 20\/12\/2026/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/2 rules, 1 unreviewed/i)).toBeInTheDocument();
  });

  it("shows the server's REVIEW_REQUIRED message when enabling an unreviewed rule", async () => {
    mock.current.rpcs.set_erx_rule_enabled = () => ({ data: null, error: { message: "REVIEW_REQUIRED" } });
    renderCard();
    const sw = (await screen.findAllByRole("switch", { name: "Enable Penicillins" }))[0];
    fireEvent.click(sw);
    expect(await screen.findByText(/clinician must review this rule/i)).toBeInTheDocument();
    expect(calls("set_erx_rule_enabled")[0]).toEqual({ _id: "r1", _enabled: true });
    expect(sw).not.toBeChecked();
  });

  it("marks reviewed, then enables", async () => {
    renderCard();
    fireEvent.click((await screen.findAllByRole("button", { name: "Mark reviewed" }))[0]);
    fireEvent.change(await screen.findByLabelText("Reviewer name"), { target: { value: "Dr Singh" } });
    fireEvent.change(screen.getByLabelText("Review date"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save review" }));
    await waitFor(() => expect(calls("mark_erx_rule_reviewed")).toEqual([{ _id: "r1", _reviewer: "Dr Singh", _on: "2026-12-20" }]));
    expect((await screen.findAllByText(/reviewed by dr singh on 20\/12\/2026/i)).length).toBeGreaterThan(0);
    fireEvent.click((await screen.findAllByRole("switch", { name: "Enable Penicillins" }))[0]);
    await waitFor(() => expect(calls("set_erx_rule_enabled")).toEqual([{ _id: "r1", _enabled: true }]));
    await waitFor(() => expect(screen.getAllByRole("switch", { name: "Enable Penicillins" })[0]).toBeChecked());
  });

  it("shows the rule's parameters in the review dialog and clears the old error after a review", async () => {
    mock.current.rpcs.set_erx_rule_enabled = () => ({ data: null, error: { message: "REVIEW_REQUIRED" } });
    renderCard();
    fireEvent.click((await screen.findAllByRole("switch", { name: "Enable Penicillins" }))[0]);
    expect(await screen.findByText(/clinician must review this rule/i)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Mark reviewed" })[0]);
    expect((await screen.findByTestId("review-params")).textContent).toContain("ampicillin");
    fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: "Dr Singh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save review" }));
    await waitFor(() => expect(screen.queryByText(/clinician must review this rule/i)).not.toBeInTheDocument());
  });

  it("tells a Team member they cannot see the rules instead of showing an empty list", async () => {
    mock.current.tables.erx_rules = { data: [], error: null };
    renderCard(true, false);
    expect(await screen.findByText(/only the platform owner/i)).toBeInTheDocument();
    expect(screen.queryByText(/0 rules/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no rules yet/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add rule" })).toBeDisabled();
  });

  it("adds a rule with the typed payload", async () => {
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "elderly" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Diazepam 65+" } });
    fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "info" } });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "Beers" } });
    fireEvent.change(screen.getByLabelText("Parameters (JSON)"), { target: { value: '{"generic":"diazepam","min_age":65}' } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add rule" }).at(-1)!);
    await waitFor(() =>
      expect(calls("upsert_erx_rule")).toEqual([
        { _rule: { kind: "elderly", name: "Diazepam 65+", params: { generic: "diazepam", min_age: 65 }, severity: "info", source: "Beers" } },
      ]),
    );
    expect((await screen.findAllByText("Diazepam 65+")).length).toBeGreaterThan(0);
  });

  it("refuses params that are not a JSON object without calling the server", async () => {
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "X" } });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "S" } });
    fireEvent.change(screen.getByLabelText("Parameters (JSON)"), { target: { value: "nope" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add rule" }).at(-1)!);
    expect(await screen.findByText(/must be a json object/i)).toBeInTheDocument();
    expect(calls("upsert_erx_rule")).toHaveLength(0);
  });

  it("disables the controls without flags.manage", async () => {
    renderCard(false, false);
    expect(await screen.findByText(/only the platform owner/i)).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add rule" })).toBeDisabled();
  });

  it("is shown on the Flags page", async () => {
    render(
      <SuperAdminAccessProvider value={buildSuperAdminAccess(true, {})}>
        <SAFlags />
      </SuperAdminAccessProvider>,
    );
    expect(await screen.findByText("Prescribing safety rules")).toBeInTheDocument();
  });
});
