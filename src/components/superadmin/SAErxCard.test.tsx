import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SAErxCard from "./SAErxCard";
import { SuperAdminAccessProvider, buildSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof createTableMock> }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

const calls = () => mock.current.rpc.mock.calls.filter((c: unknown[]) => c[0] === "set_erx_settings");

const renderCard = () =>
  render(
    <SuperAdminAccessProvider value={buildSuperAdminAccess(false, { "flags.manage": true })}>
      <SAErxCard />
    </SuperAdminAccessProvider>,
  );

describe("SAErxCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current = createTableMock();
    mock.current.rpcs.set_erx_settings = () => ({ data: { ok: true }, error: null });
    mock.current.tables.platform_settings = { data: [{ key: "erx_smart_enabled", value: false }], error: null };
  });

  it("shows the stored value", async () => {
    mock.current.tables.platform_settings = { data: [{ key: "erx_smart_enabled", value: true }], error: null };
    renderCard();
    const sw = await screen.findByRole("switch", { name: /smart prescribing available to clinics/i });
    await waitFor(() => expect(sw).toBeChecked());
  });

  it("toggling calls the RPC with exactly the changed key", async () => {
    renderCard();
    const sw = await screen.findByRole("switch");
    await waitFor(() => expect(sw).not.toBeDisabled());
    fireEvent.click(sw);
    await waitFor(() => expect(calls()).toHaveLength(1));
    expect(calls()[0][1]).toEqual({ _changes: { erx_smart_enabled: true } });
    await waitFor(() => expect(sw).toBeChecked());
  });

  it("shows the error and keeps the old value on FORBIDDEN", async () => {
    mock.current.rpcs.set_erx_settings = () => ({ data: { ok: false, error: "FORBIDDEN" }, error: null });
    renderCard();
    const sw = await screen.findByRole("switch");
    await waitFor(() => expect(sw).not.toBeDisabled());
    fireEvent.click(sw);
    expect(await screen.findByRole("alert")).toHaveTextContent(/permission/i);
    expect(sw).not.toBeChecked();
  });

  it("shows the error on INVALID_VALUE", async () => {
    mock.current.rpcs.set_erx_settings = () => ({ data: { ok: false, error: "INVALID_VALUE" }, error: null });
    renderCard();
    const sw = await screen.findByRole("switch");
    await waitFor(() => expect(sw).not.toBeDisabled());
    fireEvent.click(sw);
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid/i);
  });
});
