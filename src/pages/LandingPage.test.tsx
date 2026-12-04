import { render, screen, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/landing/LandingNavbar", () => ({ default: () => <nav data-testid="nav" /> }));
vi.mock("@/components/landing/LandingHero", () => ({ default: () => <h1>Hero headline</h1> }));
// The heavy sections are a separate chunk; stand-ins keep this test about the loading behaviour.
vi.mock("./LandingBelowFold", () => ({
  LandingSections: () => <section id="pricing">Pricing section</section>,
  LandingFooterBlock: () => <footer>Footer block</footer>,
}));

import LandingPage from "./LandingPage";

const at = (path = "/") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <LandingPage />
    </MemoryRouter>,
  );

afterEach(() => vi.restoreAllMocks());

describe("LandingPage", () => {
  it("shows the hero straight away and loads the sections and footer after it", async () => {
    at();
    expect(screen.getByRole("heading", { level: 1, name: "Hero headline" })).toBeInTheDocument();
    expect(screen.queryByText("Pricing section")).toBeNull();
    expect(await screen.findByText("Pricing section")).toBeInTheDocument();
    expect(await screen.findByText("Footer block")).toBeInTheDocument();
  });

  it("keeps exactly one <main>, with the footer outside it", async () => {
    const { container } = at();
    await screen.findByText("Footer block");
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelector("main")!.contains(screen.getByText("Pricing section"))).toBe(true);
    expect(container.querySelector("main")!.contains(screen.getByText("Footer block"))).toBe(false);
  });

  it("sets the page title and canonical address", () => {
    at();
    expect(document.title).toBe("Doctor Website & Clinic Management Software | Doctylia");
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toMatch(/\/$/);
  });

  it("scrolls to a #section link once the section has loaded (it is not there on first render)", async () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    at("/#pricing");
    expect(document.getElementById("pricing")).toBeNull();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(document.getElementById("pricing")).not.toBeNull();
  });

  it("gives up quietly on a hash that never appears", async () => {
    vi.useFakeTimers();
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    at("/#does-not-exist");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(scroll).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
