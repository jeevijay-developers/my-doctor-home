import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import SAErxDrugSourceCard from "./SAErxDrugSourceCard";
import { SuperAdminAccessProvider, buildSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";

const fetchStatus = vi.hoisted(() => vi.fn());
// The spy answers with an Error value for a failure; the stand-in turns it into a rejection itself.
vi.mock("@/lib/rx/drugMaster", () => ({
  fetchDrugSourceStatus: async (...a: unknown[]) => {
    const v = await fetchStatus(...a);
    if (v instanceof Error) throw v;
    return v;
  },
}));

const status = (over: Record<string, unknown> = {}) => ({
  source: "nrces", release: "2026-12-01", finished: true, inserted: 120, updated: 4, skipped: 3, rejected: 2, deactivated: 7, activeRows: 5400, ...over,
});
const renderCard = (isOwner = true) =>
  render(
    <SuperAdminAccessProvider value={buildSuperAdminAccess(isOwner, { "flags.manage": true })}>
      <SAErxDrugSourceCard />
    </SuperAdminAccessProvider>,
  );

beforeEach(() => fetchStatus.mockReset());

describe("SAErxDrugSourceCard", () => {
  it("shows the loaded release of each source with its counts", async () => {
    fetchStatus.mockResolvedValue({ sources: [status(), status({ source: "seed", release: "2026-01-01", finished: false, activeRows: 90 })] });
    renderCard();
    expect(await screen.findByText("nrces")).toBeInTheDocument();
    expect(screen.getAllByText(/01\/12\/2026/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/5,?400 active/).length).toBeGreaterThan(0);
    for (const t of [/120 inserted/, /4 updated/, /3 skipped/, /2 rejected/, /7 deactivated/]) expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Finished").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not finished").length).toBeGreaterThan(0);
  });

  it("is read-only and says imports run from the CLI tool", async () => {
    fetchStatus.mockResolvedValue({ sources: [status()] });
    renderCard();
    await screen.findByText("nrces");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/tools\/drug-import/)).toBeInTheDocument();
  });

  it("shows an empty state when nothing was imported", async () => {
    fetchStatus.mockResolvedValue({ sources: [] });
    renderCard();
    expect(await screen.findByText(/no release has been loaded/i)).toBeInTheDocument();
  });

  it("shows an error when the read fails", async () => {
    fetchStatus.mockResolvedValue(new Error("denied"));
    renderCard();
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
  });

  it("tells a non-owner it is owner-only and reads nothing", () => {
    renderCard(false);
    expect(screen.getByText(/only the platform owner/i)).toBeInTheDocument();
    expect(fetchStatus).not.toHaveBeenCalled();
  });
});
