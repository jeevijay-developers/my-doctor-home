import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableMock } from "@/test/tableMock";
import { listRules, saveRule, setEnabled, markReviewed, ruleErrorMessage, parseParams } from "./rulesAdmin";

type Mock = ReturnType<typeof createTableMock>;
const mock = vi.hoisted(() => ({ current: null as unknown as Mock }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));

const lastArgs = (fn: string) => mock.current.rpc.mock.calls.filter((c: unknown[]) => c[0] === fn).at(-1)?.[1] as Record<string, Record<string, unknown>>;

describe("rulesAdmin", () => {
  beforeEach(() => {
    mock.current = createTableMock();
  });

  it("maps server codes to readable text", () => {
    expect(ruleErrorMessage({ message: "REVIEW_REQUIRED" })).toMatch(/clinician must review/i);
    expect(ruleErrorMessage({ message: "FORBIDDEN" })).toMatch(/permission/i);
    expect(ruleErrorMessage({ message: "INVALID_VALUE" })).toMatch(/invalid value/i);
    expect(ruleErrorMessage({ message: "boom" })).toMatch(/try again/i);
    expect(ruleErrorMessage(null)).toMatch(/try again/i);
  });

  it("lists rules from the table", async () => {
    mock.current.tables.erx_rules = {
      data: [{ id: "1", kind: "kidney", name: "N", params: { a: 1 }, severity: "warn", source: "s", enabled: false, reviewed_by: null, reviewed_on: null }],
      error: null,
    };
    const r = await listRules();
    expect(r.ok && r.data[0]).toMatchObject({ id: "1", enabled: false, reviewed_by: null, version: 1 });
  });

  it("reports a failed list", async () => {
    mock.current.tables.erx_rules = { data: null, error: { message: "FORBIDDEN" } };
    expect(await listRules()).toEqual({ ok: false, error: expect.stringMatching(/permission/i) });
  });

  it("saves with the whole rule and no notes key when notes are not given", async () => {
    mock.current.rpcs.upsert_erx_rule = () => ({ data: "new-id", error: null });
    const r = await saveRule({ kind: "elderly", name: " X ", params: { min_age: 65 }, severity: "info", source: " src " });
    expect(r).toEqual({ ok: true, data: "new-id" });
    expect(lastArgs("upsert_erx_rule")).toEqual({
      _rule: { kind: "elderly", name: "X", params: { min_age: 65 }, severity: "info", source: "src" },
    });
  });

  it("sends the id and explicit null notes when editing", async () => {
    mock.current.rpcs.upsert_erx_rule = () => ({ data: "1", error: null });
    await saveRule({ id: "1", kind: "elderly", name: "X", params: {}, severity: "info", source: "s", notes: null });
    expect(lastArgs("upsert_erx_rule")._rule).toMatchObject({ id: "1", notes: null });
  });

  it("maps a save error", async () => {
    mock.current.rpcs.upsert_erx_rule = () => ({ data: null, error: { message: "INVALID_PARAMS" } });
    const r = await saveRule({ kind: "elderly", name: "X", params: {}, severity: "info", source: "s" });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/parameters/i) });
  });

  it("enables with the exact arguments and surfaces REVIEW_REQUIRED", async () => {
    mock.current.rpcs.set_erx_rule_enabled = () => ({ data: null, error: { message: "REVIEW_REQUIRED" } });
    const r = await setEnabled("1", true);
    expect(lastArgs("set_erx_rule_enabled")).toEqual({ _id: "1", _enabled: true });
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/clinician must review/i) });
  });

  it("marks reviewed with trimmed reviewer", async () => {
    mock.current.rpcs.mark_erx_rule_reviewed = () => ({ data: null, error: null });
    expect(await markReviewed("1", " Dr A ", "2026-12-20")).toEqual({ ok: true });
    expect(lastArgs("mark_erx_rule_reviewed")).toEqual({ _id: "1", _reviewer: "Dr A", _on: "2026-12-20" });
  });

  it("turns a thrown call into a readable error", async () => {
    (mock.current.client as { rpc: unknown }).rpc = vi.fn(async () => {
      throw new Error("network");
    });
    expect(await setEnabled("1", false)).toEqual({ ok: false, error: expect.stringMatching(/try again/i) });
  });

  it("parses params as a JSON object only", () => {
    expect(parseParams('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseParams("[1]").ok).toBe(false);
    expect(parseParams("nope").ok).toBe(false);
  });
});
