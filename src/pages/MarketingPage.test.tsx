import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/landing/LandingNavbar", () => ({ default: () => <nav data-testid="nav" /> }));
vi.mock("@/components/landing/LandingFooter", () => ({ default: () => <footer /> }));
vi.mock("./NotFound", () => ({ default: () => <h1>Page not found</h1> }));

import MarketingPage from "./MarketingPage";

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<MarketingPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe("MarketingPage", () => {
  it("renders a specialty page from the shared data, with a trial link and related links", () => {
    at("/clinic-software-for/dentists");
    expect(screen.getByRole("heading", { level: 1, name: "Clinic management software for dentists" })).toBeInTheDocument();
    expect(screen.getByText(/tooth chart/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Start 7-Day Free Trial/ })).toHaveAttribute("href", "/auth?mode=signup");
    expect(screen.getByRole("link", { name: "Clinic management software" })).toHaveAttribute("href", "/clinic-management-software");
    expect(document.title).toBe("Clinic Software for Dentists | Doctylia");
  });

  it("lists every group on the hub", () => {
    at("/solutions");
    for (const t of ["Start here", "By task", "By specialty", "By city", "Comparing options"]) {
      expect(screen.getByRole("heading", { name: t })).toBeInTheDocument();
    }
    expect(screen.getByRole("link", { name: "Dentists" })).toHaveAttribute("href", "/clinic-software-for/dentists");
  });

  it("shows the trademark note on comparison pages only", () => {
    const { unmount } = at("/compare/practo-ray");
    expect(screen.getByText(/trademarks belong to their owners/i)).toBeInTheDocument();
    unmount();
    at("/doctor-website");
    expect(screen.queryByText(/trademarks/i)).toBeNull();
  });

  it("falls back to the not-found page for an unknown address", () => {
    at("/clinic-software-for/nobody");
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});
