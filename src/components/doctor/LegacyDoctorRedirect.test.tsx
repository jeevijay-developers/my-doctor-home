import { render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LegacyDoctorRedirect from "./LegacyDoctorRedirect";

const resolve = vi.fn();
vi.mock("@/lib/clinicSlugResolve", () => ({ resolveClinicSlug: (s: string) => resolve(s) }));

const Where = () => {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.hash}</p>;
};
const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/dr/:slug/doctor/:doctorSlug" element={<LegacyDoctorRedirect />} />
        <Route path="/dr/:slug" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );

describe("LegacyDoctorRedirect", () => {
  beforeEach(() => resolve.mockReset());
  it("sends an old doctor URL to the clinic page's doctors section", async () => {
    resolve.mockResolvedValue("city-clinic");
    const { getByTestId } = renderAt("/dr/city-clinic/doctor/dr-asha");
    await waitFor(() => expect(getByTestId("where").textContent).toBe("/dr/city-clinic#doctors"));
  });
  it("an old clinic slug resolves to the current slug in one hop", async () => {
    resolve.mockResolvedValue("new-clinic");
    const { getByTestId } = renderAt("/dr/old-clinic/doctor/dr-asha");
    await waitFor(() => expect(getByTestId("where").textContent).toBe("/dr/new-clinic#doctors"));
  });
  it("an unknown slug still lands on /dr/:slug (the page shows not found)", async () => {
    resolve.mockResolvedValue(null);
    const { getByTestId } = renderAt("/dr/zzz/doctor/x");
    await waitFor(() => expect(getByTestId("where").textContent).toBe("/dr/zzz#doctors"));
  });
});
