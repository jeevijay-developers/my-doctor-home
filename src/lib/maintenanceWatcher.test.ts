import { describe, it, expect, vi, beforeEach } from "vitest";

const sb = vi.hoisted(() => ({
  rows: [] as Array<{ key: string; value: unknown }>,
  fail: false,
  onHandlers: [] as Array<() => void>,
  removed: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        then: (ok: (r: unknown) => unknown, bad?: (e: unknown) => unknown) =>
          sb.fail ? Promise.reject(new Error("db down")).then(ok, bad) : Promise.resolve({ data: sb.rows }).then(ok, bad),
      }),
    }),
    channel: () => ({
      on: (_e: string, _f: unknown, cb: () => void) => {
        sb.onHandlers.push(cb);
        return { subscribe: () => undefined };
      },
    }),
    removeChannel: sb.removed,
  },
}));

import { watchMaintenance } from "./maintenanceWatcher";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("watchMaintenance", () => {
  beforeEach(() => {
    sb.rows = [];
    sb.fail = false;
    sb.onHandlers.length = 0;
    sb.removed.mockReset();
  });

  it("reports true only for maintenance_mode strictly true", async () => {
    const cb = vi.fn();
    sb.rows = [{ key: "maintenance_mode", value: true }];
    watchMaintenance(cb);
    await tick();
    expect(cb).toHaveBeenLastCalledWith(true);

    const cb2 = vi.fn();
    sb.rows = [{ key: "maintenance_mode", value: "true" }, { key: "other", value: true }];
    watchMaintenance(cb2);
    await tick();
    expect(cb2).toHaveBeenLastCalledWith(false);
  });

  it("re-reads on a realtime change", async () => {
    const cb = vi.fn();
    watchMaintenance(cb);
    await tick();
    expect(cb).toHaveBeenLastCalledWith(false);
    sb.rows = [{ key: "maintenance_mode", value: true }];
    sb.onHandlers[0]();
    await tick();
    expect(cb).toHaveBeenLastCalledWith(true);
  });

  it("fails open: a database error reports nothing", async () => {
    sb.fail = true;
    const cb = vi.fn();
    watchMaintenance(cb);
    await tick();
    expect(cb).not.toHaveBeenCalled();
  });

  it("stops reporting and removes its channel after unsubscribe", async () => {
    const cb = vi.fn();
    const stop = watchMaintenance(cb);
    await tick();
    stop();
    cb.mockReset();
    sb.rows = [{ key: "maintenance_mode", value: true }];
    sb.onHandlers[0]();
    await tick();
    expect(cb).not.toHaveBeenCalled();
    expect(sb.removed).toHaveBeenCalledTimes(1);
  });
});
