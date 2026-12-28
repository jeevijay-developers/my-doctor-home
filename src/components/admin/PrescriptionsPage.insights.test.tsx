/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrescriptionsPage from "./PrescriptionsPage";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
const erx = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erx.enabled, loading: false }) }));
const who = vi.hoisted(() => ({ current: { isStaff: false, keys: [] as string[] } }));
vi.mock("@/hooks/useProfile", () => {
  const profile = { id: "doc-1", full_name: "Dr Test", clinic_name: "Test Clinic" };
  return {
    useProfile: () => ({
      profile,
      isStaff: who.current.isStaff,
      role: who.current.isStaff ? "doctor" : "owner",
      myPractitionerId: null,
      can: (k: string) => !who.current.isStaff || who.current.keys.includes(k),
    }),
  };
});
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, active: [], bookable: [], practitioners: [], byId: () => undefined }),
}));
vi.mock("@/contexts/TrialStatusContext", () => ({ useTrialStatus: () => ({ accessLevel: "full" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const renderPage = () => render(<MemoryRouter initialEntries={["/admin/prescriptions"]}><PrescriptionsPage /></MemoryRouter>);
const link = () => screen.queryByRole("link", { name: /insights/i });

describe("PrescriptionsPage - Insights link", () => {
  beforeEach(() => {
    erx.enabled = true;
    who.current = { isStaff: false, keys: [] };
    mock.current = createTableMock();
    mock.current.tables.prescriptions = { data: [], count: 0, error: null };
  });

  it("shows for the owner when smart prescribing is on", async () => {
    renderPage();
    expect((await screen.findByRole("link", { name: /insights/i })).getAttribute("href")).toBe("/admin/prescriptions/insights");
  });

  it("shows for staff holding prescriptions.insights", async () => {
    who.current = { isStaff: true, keys: ["prescriptions.view", "prescriptions.insights"] };
    renderPage();
    expect(await screen.findByRole("link", { name: /insights/i })).toBeInTheDocument();
  });

  it("is absent for staff without the key", async () => {
    who.current = { isStaff: true, keys: ["prescriptions.view", "prescriptions.create"] };
    renderPage();
    await screen.findByRole("heading", { name: /prescriptions/i });
    expect(link()).toBeNull();
  });

  it("is absent for everyone when smart prescribing is off", async () => {
    erx.enabled = false;
    renderPage();
    await screen.findByRole("heading", { name: /prescriptions/i });
    expect(link()).toBeNull();
  });
});
