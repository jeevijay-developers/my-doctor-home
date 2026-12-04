import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MaintenanceGate from "./MaintenanceGate";

// watchMaintenance(onChange) -> unsubscribe. The mock lets each test decide what the database says.
const watchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/maintenanceWatcher", () => ({ watchMaintenance: watchMock }));

const reply = (value: boolean | null) =>
  watchMock.mockImplementation((cb: (m: boolean) => void) => {
    if (value !== null) cb(value);
    return () => undefined;
  });

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MaintenanceGate>app content</MaintenanceGate>
    </MemoryRouter>,
  );

describe("MaintenanceGate", () => {
  beforeEach(() => {
    watchMock.mockReset();
  });

  it("shows the maintenance page to the public when maintenance mode is on", async () => {
    reply(true);
    renderAt("/dr/some-doctor");
    expect(await screen.findByText(/be right back/)).toBeInTheDocument();
    expect(screen.queryByText("app content")).not.toBeInTheDocument();
  });

  it("never locks out the superadmin panel", async () => {
    reply(true);
    renderAt("/superadmin/settings");
    await waitFor(() => expect(watchMock).toHaveBeenCalled());
    expect(screen.getByText("app content")).toBeInTheDocument();
    expect(screen.queryByText(/be right back/)).not.toBeInTheDocument();
  });

  it("never locks out auth pages", async () => {
    reply(true);
    renderAt("/auth");
    await waitFor(() => expect(watchMock).toHaveBeenCalled());
    expect(screen.getByText("app content")).toBeInTheDocument();
  });

  it("renders the app when maintenance mode is off", async () => {
    reply(false);
    renderAt("/");
    await waitFor(() => expect(watchMock).toHaveBeenCalled());
    expect(screen.getByText("app content")).toBeInTheDocument();
  });

  it("renders the app immediately, before the maintenance check has answered (no blocking, no flash)", () => {
    reply(null);
    renderAt("/");
    expect(screen.getByText("app content")).toBeInTheDocument();
  });

  it("switches to the maintenance page when the flag turns on later (realtime), and back off again", async () => {
    let push: (m: boolean) => void = () => undefined;
    watchMock.mockImplementation((cb: (m: boolean) => void) => {
      push = cb;
      return () => undefined;
    });
    renderAt("/");
    await waitFor(() => expect(watchMock).toHaveBeenCalled());
    push(true);
    expect(await screen.findByText(/be right back/)).toBeInTheDocument();
    push(false);
    expect(await screen.findByText("app content")).toBeInTheDocument();
  });

  it("stops watching when it unmounts", async () => {
    const stop = vi.fn();
    watchMock.mockImplementation(() => stop);
    const { unmount } = renderAt("/");
    await waitFor(() => expect(watchMock).toHaveBeenCalled());
    unmount();
    expect(stop).toHaveBeenCalled();
  });
});
