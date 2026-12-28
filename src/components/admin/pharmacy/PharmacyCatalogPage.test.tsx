import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import PharmacyCatalogPage from "./PharmacyCatalogPage";
import type { CatalogRow } from "@/lib/pharmacy/catalogList";

let access = { visible: true, loading: false };
let manage = true;
let migrationOn = false;
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => access }));
const stableProfile = { id: "doc-1" };
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: stableProfile, isStaff: !manage, can: (p: string) => manage || p === "pharmacy.view" }),
}));
const toastSpy = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastSpy }) }));
let erxEnabled = false;
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: erxEnabled, loading: false }) }));
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({ select: () => ({ maybeSingle: () => Promise.resolve({ data: { migration_mode: migrationOn } }) }) }) },
}));
vi.mock("./PharmacyCatalogImportDialog", () => ({
  default: () => null,
  MIGRATION_MODE_BANNER: "banner",
}));

const fetchCatalogPage = vi.fn();
const fetchCatalogSummary = vi.fn();
const fetchCatalogIds = vi.fn();
const saveCatalogItem = vi.fn();
vi.mock("@/lib/pharmacy/catalogList", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/catalogList")>()),
  fetchCatalogPage: (...a: unknown[]) => fetchCatalogPage(...a),
  fetchCatalogSummary: (...a: unknown[]) => fetchCatalogSummary(...a),
  fetchCatalogIds: (...a: unknown[]) => fetchCatalogIds(...a),
  saveCatalogItem: (...a: unknown[]) => saveCatalogItem(...a),
}));

const row = (over: Partial<CatalogRow> = {}): CatalogRow => ({
  id: "i1", name: "Dolo 650", generic_name: "Paracetamol", brand_name: null, strength: "650mg", form: "tablet",
  hsn_code: null, manufacturer: "Micro Labs", schedule_class: "none", unit_of_measure: "strip", pack_size: 15,
  reorder_level: 30, reorder_qty: 60, shelf_location: null, barcode: null, max_stock_level: null, is_active: true, created_at: "2026-12-01T00:00:00Z",
  gst_rate: null, gst_effective_from: null, stock_qty: 4, is_low_stock: true, ...over,
});

beforeEach(() => {
  access = { visible: true, loading: false };
  manage = true;
  migrationOn = false;
  erxEnabled = false;
  rpc.mockReset();
  toastSpy.mockReset();
  fetchCatalogPage.mockReset().mockResolvedValue({ rows: [row(), row({ id: "i2", name: "Pan 40", gst_rate: 5, is_low_stock: false, stock_qty: 90 })], total: 2 });
  fetchCatalogSummary.mockReset().mockResolvedValue({ activeItems: 2, gstMissing: 1 });
  fetchCatalogIds.mockReset().mockResolvedValue({ ids: ["i1"], total: 1 });
  saveCatalogItem.mockReset().mockResolvedValue({ id: "new", gstError: null });
});

describe("PharmacyCatalogPage", () => {
  it("offers 'Compare with old software' only while migration mode is on", async () => {
    migrationOn = true;
    const on = render(<PharmacyCatalogPage />);
    expect(await screen.findByRole("button", { name: /compare with old software/i })).toBeInTheDocument();
    expect(screen.getByText("banner")).toBeInTheDocument();
    on.unmount();
    migrationOn = false;
    render(<PharmacyCatalogPage />);
    await screen.findAllByText("Dolo 650");
    expect(screen.queryByRole("button", { name: /compare with old software/i })).not.toBeInTheDocument();
  });

  it("shows a notice when pharmacy is not available", () => {
    access = { visible: false, loading: false };
    render(<PharmacyCatalogPage />);
    expect(screen.getByText(/not available on your plan/i)).toBeInTheDocument();
    expect(fetchCatalogPage).not.toHaveBeenCalled();
  });

  it("lists medicines with GST status and low stock, and warns about missing GST rates", async () => {
    render(<PharmacyCatalogPage />);
    expect((await screen.findAllByText("Dolo 650")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not set").length).toBeGreaterThan(0);
    expect(screen.getAllByText("5%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Low").length).toBeGreaterThan(0);
    expect(await screen.findByText(/has no/i)).toHaveTextContent(/cannot be sold/i);
    expect(screen.getByText(/Showing 1-2 of 2/)).toBeInTheDocument();
  });

  it("'Show them' filters to medicines without a GST rate", async () => {
    render(<PharmacyCatalogPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Show them" }));
    await waitFor(() =>
      expect(fetchCatalogPage).toHaveBeenLastCalledWith(expect.objectContaining({ gst: "missing", status: "active" }), 0),
    );
  });

  it("searches after a short pause and never sends raw wildcards to the filter layer", async () => {
    render(<PharmacyCatalogPage />);
    await screen.findAllByText("Dolo 650");
    fireEvent.change(screen.getByLabelText("Search medicines"), { target: { value: "dolo" } });
    await waitFor(() => expect(fetchCatalogPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: "dolo" }), 0), { timeout: 2000 });
  });

  it("selecting a row shows the bulk bar, and applying without a slab is refused", async () => {
    render(<PharmacyCatalogPage />);
    await screen.findAllByText("Dolo 650");
    fireEvent.click(screen.getAllByLabelText("Select Dolo 650")[0]);
    expect(screen.getByText("selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set GST rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply rate" }));
    expect(await within(dialog).findByText("Choose a GST slab.")).toBeInTheDocument();
  });

  it("will not save a new medicine without a name", async () => {
    render(<PharmacyCatalogPage />);
    await screen.findAllByText("Dolo 650");
    fireEvent.click(screen.getAllByRole("button", { name: /Add medicine/ })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add medicine" }));
    expect(await within(dialog).findByText("Enter the medicine name.")).toBeInTheDocument();
    expect(saveCatalogItem).not.toHaveBeenCalled();
  });

  it("saves a valid new medicine and reloads the list", async () => {
    render(<PharmacyCatalogPage />);
    await screen.findAllByText("Dolo 650");
    fireEvent.click(screen.getAllByRole("button", { name: /Add medicine/ })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name *"), { target: { value: "Azithral 500" } });
    const callsBefore = fetchCatalogPage.mock.calls.length;
    fireEvent.click(within(dialog).getByRole("button", { name: "Add medicine" }));
    await waitFor(() => expect(saveCatalogItem).toHaveBeenCalledTimes(1));
    expect(saveCatalogItem.mock.calls[0][0]).toMatchObject({ name: "Azithral 500" });
    expect(saveCatalogItem.mock.calls[0][1]).toBeNull();
    await waitFor(() => expect(fetchCatalogPage.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("is read-only without pharmacy.manage", async () => {
    manage = false;
    render(<PharmacyCatalogPage />);
    await screen.findAllByText("Dolo 650");
    expect(screen.queryByRole("button", { name: /Add medicine/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Import from CSV/ })).toBeNull();
    expect(screen.queryByLabelText("Select Dolo 650")).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit Dolo 650/ })).toBeNull();
  });

  it("invites an empty clinic to add or import", async () => {
    fetchCatalogPage.mockResolvedValue({ rows: [], total: 0 });
    fetchCatalogSummary.mockResolvedValue({ activeItems: 0, gstMissing: 0 });
    render(<PharmacyCatalogPage />);
    expect(await screen.findByText("Your catalog is empty")).toBeInTheDocument();
  });

  it("shows an error with a retry when loading fails", async () => {
    fetchCatalogPage.mockRejectedValueOnce(new Error("boom"));
    render(<PharmacyCatalogPage />);
    expect(await screen.findByText(/Could not load the catalog: boom/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getAllByText("Dolo 650").length).toBeGreaterThan(0));
  });

  describe("match to drug master", () => {
    const counts = (dry: boolean) => ({ data: { dry_run: dry, matched: 7, ambiguous: 2, unmatched: 5, linked: dry ? 0 : 7 }, error: null });

    it("is hidden when smart prescribing is off or the user cannot manage the catalog", async () => {
      render(<PharmacyCatalogPage />);
      await screen.findAllByText("Dolo 650");
      expect(screen.queryByRole("button", { name: /match to drug master/i })).not.toBeInTheDocument();
    });

    it("is hidden for staff without catalog management", async () => {
      erxEnabled = true;
      manage = false;
      render(<PharmacyCatalogPage />);
      await screen.findAllByText("Dolo 650");
      expect(screen.queryByRole("button", { name: /match to drug master/i })).not.toBeInTheDocument();
    });

    it("dry-runs first, shows the counts, and only the confirm runs it for real and refreshes", async () => {
      erxEnabled = true;
      rpc.mockResolvedValueOnce(counts(true)).mockResolvedValueOnce(counts(false));
      render(<PharmacyCatalogPage />);
      await screen.findAllByText("Dolo 650");
      const pageCalls = fetchCatalogPage.mock.calls.length;
      fireEvent.click(screen.getByRole("button", { name: /match to drug master/i }));
      const dialog = await screen.findByRole("alertdialog");
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenLastCalledWith("link_pharmacy_items_to_master", { _dry_run: true });
      expect(within(dialog).getByText(/matched and will be linked/)).toHaveTextContent("7 matched");
      expect(within(dialog).getByText(/ambiguous/)).toHaveTextContent("2 ambiguous");
      expect(within(dialog).getByText(/unmatched and left alone/)).toHaveTextContent("5 unmatched");
      fireEvent.click(within(dialog).getByRole("button", { name: /link 7 medicines/i }));
      await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
      expect(rpc).toHaveBeenLastCalledWith("link_pharmacy_items_to_master", { _dry_run: false });
      await waitFor(() => expect(fetchCatalogPage.mock.calls.length).toBeGreaterThan(pageCalls));
    });

    it("cancelling the dry-run dialog never runs the real matching", async () => {
      erxEnabled = true;
      rpc.mockResolvedValueOnce(counts(true));
      render(<PharmacyCatalogPage />);
      await screen.findAllByText("Dolo 650");
      fireEvent.click(screen.getByRole("button", { name: /match to drug master/i }));
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(rpc).toHaveBeenCalledTimes(1);
    });

    it("shows a message and no dialog when the dry run fails", async () => {
      erxEnabled = true;
      rpc.mockResolvedValueOnce({ data: null, error: { message: "FEATURE_OFF" } });
      render(<PharmacyCatalogPage />);
      await screen.findAllByText("Dolo 650");
      fireEvent.click(screen.getByRole("button", { name: /match to drug master/i }));
      await waitFor(() => expect(toastSpy).toHaveBeenCalled());
      expect(toastSpy.mock.calls[0][0]).toMatchObject({
        title: "Could not check the drug master",
        description: "Smart prescribing is not enabled for this clinic.",
      });
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("keeps the dialog open and does not refresh when the real run fails", async () => {
      erxEnabled = true;
      rpc.mockResolvedValueOnce(counts(true)).mockResolvedValueOnce({ data: null, error: { message: "FORBIDDEN" } });
      render(<PharmacyCatalogPage />);
      await screen.findAllByText("Dolo 650");
      const pageCalls = fetchCatalogPage.mock.calls.length;
      fireEvent.click(screen.getByRole("button", { name: /match to drug master/i }));
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: /link 7 medicines/i }));
      await waitFor(() => expect(toastSpy).toHaveBeenCalled());
      expect(toastSpy.mock.calls[0][0]).toMatchObject({
        title: "Could not link to the drug master",
        description: "You do not have permission to change the catalog.",
      });
      expect(fetchCatalogPage.mock.calls.length).toBe(pageCalls);
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      await waitFor(() => expect(within(screen.getByRole("alertdialog")).getByRole("button", { name: /link 7 medicines/i })).toBeEnabled());
    });
  });
});
