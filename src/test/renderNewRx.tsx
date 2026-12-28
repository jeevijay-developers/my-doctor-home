import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import NewPrescriptionPage from "@/components/admin/NewPrescriptionPage";
import PrescriptionsPage from "@/components/admin/PrescriptionsPage";

export const NEW_RX_URL = "/admin/prescriptions/new";

/** Shows the router's current path + query, so a test can assert where the app navigated to. */
export const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{l.pathname}{l.search}</div>;
};

/**
 * Renders the router the way the admin app has it: the New prescription page at /admin/prescriptions/new and
 * the list at /admin/prescriptions (where Back and a closed slip lead). The caller mocks supabase/hooks as for
 * any page test.
 */
export function renderNewRx(url: string = NEW_RX_URL) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/admin/prescriptions/new" element={<NewPrescriptionPage />} />
        <Route path="/admin/prescriptions" element={<PrescriptionsPage />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

/** Renders the New prescription page and waits until its form is on screen (not while a link is still loading). */
export async function openNewRx(url: string = NEW_RX_URL): Promise<HTMLElement> {
  renderNewRx(url);
  await screen.findByRole("heading", { name: /new prescription/i });
  await waitFor(() => expect(screen.queryByText(/Loading the prescription details/)).not.toBeInTheDocument());
  return document.body;
}
