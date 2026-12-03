import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof createTableMock> }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));

import { endMigrationMode, fetchAllBatches, fetchLicenceInfo, snapshotBatchIds } from "./migrationData";

const batches = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `b${String(i).padStart(6, "0")}`, item_name: `I${i}`, stock_qty: 1 }));

// Serves `total` rows, honouring the .range(from, to) the code asks for.
const serve = (total: number) => (ops: [string, ...unknown[]][]) => {
  const r = ops.find((o) => o[0] === "range") as [string, number, number];
  const all = batches(total);
  return { data: r ? all.slice(r[1], r[2] + 1) : all, error: null };
};

describe("fetchAllBatches", () => {
  beforeEach(() => { mock.current = createTableMock(); });

  it("pages through more than 1000 rows, in a stable order, only rows with stock", async () => {
    mock.current.tables.pharmacy_batches_v = serve(2500);
    const snap = await fetchAllBatches();
    expect(snap.rows).toHaveLength(2500);
    expect(snap.truncated).toBe(false);
    const q = mock.current.opsOf("pharmacy_batches_v");
    expect(q).toHaveLength(3);
    expect(q[0].ops).toContainEqual(["gt", "stock_qty", 0]);
    expect(q[0].ops).toContainEqual(["order", "id", { ascending: true }]);
    expect(q.map((x) => x.ops.find((o) => o[0] === "range")?.slice(1))).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("stops after one request when the first page is short, and narrows by clinic when given", async () => {
    mock.current.tables.pharmacy_batches_v = serve(10);
    await fetchAllBatches("doc-1");
    expect(mock.current.opsOf("pharmacy_batches_v")).toHaveLength(1);
    expect(mock.current.opsOf("pharmacy_batches_v")[0].ops).toContainEqual(["eq", "doctor_id", "doc-1"]);
  });

  it("reads exactly 20,000 rows without calling it truncated, and flags more than that", async () => {
    mock.current.tables.pharmacy_batches_v = serve(20000);
    expect(await fetchAllBatches()).toMatchObject({ truncated: false });
    expect((await fetchAllBatches()).rows).toHaveLength(20000);
    mock.current.tables.pharmacy_batches_v = serve(20001);
    expect(await fetchAllBatches()).toMatchObject({ truncated: true });
  });

  it("throws the database message on an error", async () => {
    mock.current.tables.pharmacy_batches_v = { data: null, error: { message: "boom" } };
    await expect(fetchAllBatches()).rejects.toThrow("boom");
  });
});

describe("snapshotBatchIds", () => {
  beforeEach(() => { mock.current = createTableMock(); });
  it("returns the ids, or null when the list is incomplete or unreadable", async () => {
    mock.current.tables.pharmacy_batches_v = serve(3);
    expect([...(await snapshotBatchIds()) as Set<string>]).toEqual(["b000000", "b000001", "b000002"]);
    mock.current.tables.pharmacy_batches_v = serve(20001);
    expect(await snapshotBatchIds()).toBeNull();
    mock.current.tables.pharmacy_batches_v = { data: null, error: { message: "x" } };
    expect(await snapshotBatchIds()).toBeNull();
  });
});

describe("fetchLicenceInfo / endMigrationMode", () => {
  beforeEach(() => { mock.current = createTableMock(); });
  it("requires a licence only for a licensed pharmacy", async () => {
    mock.current.tables.pharmacy_settings = { data: { dispensing_mode: "licensed_pharmacy", pharmacy_license_number: " KA-1 ", pharmacy_license_expiry: "2030-01-01" } };
    expect(await fetchLicenceInfo()).toEqual({ required: true, number: "KA-1", expiry: "2030-01-01" });
    mock.current.tables.pharmacy_settings = { data: { dispensing_mode: "doctor_dispensary" } };
    expect(await fetchLicenceInfo()).toMatchObject({ required: false, number: null });
    mock.current.tables.pharmacy_settings = { data: null, error: { message: "x" } };
    expect(await fetchLicenceInfo()).toBeNull();
  });
  it("ends the parallel run through set_pharmacy_migration_mode(false)", async () => {
    mock.current.rpcs.set_pharmacy_migration_mode = () => ({ data: null, error: null });
    await endMigrationMode();
    expect(mock.current.rpc).toHaveBeenCalledWith("set_pharmacy_migration_mode", { _on: false });
    mock.current.rpcs.set_pharmacy_migration_mode = () => ({ data: null, error: { message: "NOT_ALLOWED" } });
    await expect(endMigrationMode()).rejects.toThrow("NOT_ALLOWED");
  });
});
