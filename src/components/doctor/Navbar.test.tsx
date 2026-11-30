import "./__test__/intersectionObserverStub";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Navbar from "./Navbar";
import { useDoctorData } from "@/contexts/DoctorContext";

vi.mock("@/contexts/DoctorContext", () => ({ useDoctorData: vi.fn() }));
vi.mock("./motion/scroll", () => ({ dsScrollTo: vi.fn(), dsScrollToTop: vi.fn() }));

const mockData = (settings: Record<string, unknown> = {}) =>
  vi.mocked(useDoctorData).mockReturnValue({
    profile: { full_name: "asha rao", specialization: "Pediatrician" },
    settings,
  } as never);

const renderNav = () =>
  render(
    <MemoryRouter initialEntries={["/dr/asha"]}>
      <Routes>
        <Route path="/dr/:slug" element={<Navbar />} />
      </Routes>
    </MemoryRouter>,
  );

const sectionLinks = () =>
  within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("button").map((b) => b.textContent);

describe("Navbar", () => {
  beforeEach(() => mockData());

  it("shows only About, Articles and Contact as section links (My appointment is separate)", () => {
    mockData({ show_gallery: true });
    renderNav();
    expect(sectionLinks()).toEqual(["About", "Articles", "Contact"]);
    expect(screen.getAllByRole("link", { name: /My appointment/ })[0]).toHaveAttribute("href", "/dr/asha/manage");
  });

  it("leaves out About and Articles when the doctor has switched them off, but always keeps Contact", () => {
    mockData({ show_about: false, show_blog: false });
    renderNav();
    expect(sectionLinks()).toEqual(["Contact"]);
  });

  it("names the doctor and keeps Book appointment and My appointment one tap away", () => {
    renderNav();
    expect(screen.getByText("Dr. Asha Rao")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Book appointment/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /My appointment/ })[0]).toHaveAttribute("href", "/dr/asha/manage");
  });

  it("has a theme toggle", () => {
    renderNav();
    expect(screen.getByRole("button", { name: /Switch to (light|dark) theme/ })).toBeInTheDocument();
  });

  describe("clinic with several doctors", () => {
    const team = (settings: Record<string, unknown> = {}, profile: Record<string, unknown> = {}) =>
      vi.mocked(useDoctorData).mockReturnValue({
        profile: { full_name: "asha rao", specialization: "Pediatrician", clinic_name: "Little Steps Clinic", city: "Pune", profile_photo_url: "https://x/owner.jpg", ...profile },
        settings,
        isTeamClinic: true,
      } as never);

    it("brands the page with the clinic, not the owner", () => {
      team();
      renderNav();
      expect(screen.getByText("Little Steps Clinic")).toBeInTheDocument();
      expect(screen.queryByText("Dr. Asha Rao")).not.toBeInTheDocument();
      expect(screen.queryByText("Pediatrician")).not.toBeInTheDocument();
      expect(document.querySelector('img[src*="owner.jpg"]')).toBeNull();
    });

    it("links Doctors, Services, Reviews, Articles and Contact, in page order", () => {
      team();
      renderNav();
      expect(sectionLinks()).toEqual(["Doctors", "Services", "Reviews", "Articles", "Contact"]);
      expect(screen.getAllByRole("button", { name: /Book appointment/ }).length).toBeGreaterThan(0);
    });

    it("drops links to sections the clinic switched off", () => {
      team({ show_services: false, show_reviews: false, show_blog: false });
      renderNav();
      expect(sectionLinks()).toEqual(["Doctors", "Contact"]);
    });

    it("shows the clinic logo (fixed box, alt = clinic name) instead of the initials mark; initials without one", () => {
      team({ logo_url: "https://cdn.example/logo.png" });
      const { unmount } = renderNav();
      const logo = document.querySelector('img[src*="logo.png"]')!;
      expect(logo).toHaveAttribute("alt", "Little Steps Clinic logo");
      expect(logo.className).toContain("object-contain");
      expect(logo.className).toContain("h-10 w-10");
      unmount();
      team();
      renderNav();
      expect(document.querySelector('img[src*="logo.png"]')).toBeNull();
      expect(screen.getByText("LS")).toBeInTheDocument();
    });

    it("ignores a logo URL that is not http(s)", () => {
      team({ logo_url: "javascript:alert(1)" });
      renderNav();
      expect(document.querySelector("img")).toBeNull();
    });

    it("settings.show_doctors = false removes the Doctors link", () => {
      team({ show_doctors: false });
      renderNav();
      expect(sectionLinks()).toEqual(["Services", "Reviews", "Articles", "Contact"]);
    });

    it("keeps the My appointment link", () => {
      team();
      renderNav();
      expect(screen.getAllByRole("link", { name: /My appointment/ })[0]).toHaveAttribute("href", "/dr/asha/manage");
    });

    it("without a clinic name falls back to the owner without doubling Dr.", () => {
      team({}, { clinic_name: "", full_name: "Dr. Asha Rao" });
      renderNav();
      expect(screen.getByText("Dr. Asha Rao's clinic")).toBeInTheDocument();
    });
  });
});
