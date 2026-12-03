import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PharmacyCatalogImportDialog from "./PharmacyCatalogImportDialog";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as any }));

vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));

const HEADER = "Item Name,Form,Pack Size,Batch Number,Expiry Date,MRP,Opening Stock Qty";
const GOOD = `${HEADER}\nParacetamol 500,Tablet,10,B1,15/03/2027,50,100\nAmoxicillin 250,Capsule,10,,,,0`;

const csvFile = (text: string, name = "items.csv") => new File([text], name, { type: "text/csv" });

const ACCESS_OK = { eligible: true, reason: "ok", imports_today: 1, rows_today: 10, max_rows: 1000, max_per_day: 5, max_rows_per_day: 2000 };
const OK_RESULT = (inserted: number, extra: Record<string, unknown> = {}) => ({
  data: { ok: true, inserted, duplicates: 0, rejected: [], rejected_count: 0, ...extra }, error: null,
});

const importCalls = () =>
  mock.current.rpc.mock.calls.filter((c: any[]) => c[0] === "import_pharmacy_catalog").map((c: any[]) => c[1]);

const onImported = vi.fn();
const onOpenChange = vi.fn();
const onMigrationModeChange = vi.fn();

const renderDialog = (migrationMode = false) =>
  render(
    <MemoryRouter>
      <PharmacyCatalogImportDialog
        open
        onOpenChange={onOpenChange}
        onImported={onImported}
        migrationMode={migrationMode}
        onMigrationModeChange={onMigrationModeChange}
      />
    </MemoryRouter>,
  );

const chooseFile = async (file: File) => {
  const input = (await screen.findByLabelText(/csv file/i)) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
};

describe("PharmacyCatalogImportDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current = createTableMock();
    mock.current.rpcs.get_pharmacy_import_access = () => ({ data: ACCESS_OK, error: null });
    mock.current.rpcs.import_pharmacy_catalog = (args: any) => OK_RESULT(args._rows.length);
    mock.current.rpcs.set_pharmacy_migration_mode = () => ({ data: null, error: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it("asks for a file and tells the user which columns are needed", async () => {
    renderDialog();
    expect(await screen.findByText(/import drug catalog from csv/i)).toBeInTheDocument();
    expect(await screen.findByText(/Required: Item Name, Form and Pack Size/)).toBeInTheDocument();
    expect(screen.getByText(/Up to 1,000 items and 2 MB per file/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download template/i })).toBeInTheDocument();
  });

  it("shows a file error for a file with a missing column", async () => {
    renderDialog();
    await chooseFile(csvFile("Item Name\nParacetamol"));
    expect(await screen.findByText(/Missing required column/)).toBeInTheDocument();
    expect(importCalls()).toHaveLength(0);
  });

  it("previews ready rows and rows with problems, then imports the good ones", async () => {
    renderDialog();
    await chooseFile(csvFile(`${GOOD}\nBad Row,Pill,10,,,,0`));
    expect(await screen.findByText("2 ready to import")).toBeInTheDocument();
    expect(screen.getByText("1 with problems (skipped)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^import 2 items/i }));
    expect(await screen.findByText("Imported 2 items")).toBeInTheDocument();
    expect(importCalls()).toHaveLength(1);
    expect(importCalls()[0]._rows).toHaveLength(2);
    expect(importCalls()[0]._file_name).toBe("items.csv");
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it("shows skipped duplicates and the past-expiry and assumed-cost warnings", async () => {
    mock.current.rpcs.import_pharmacy_catalog = () =>
      OK_RESULT(1, { duplicates: 1, batches_past_expiry: 2, cost_price_assumed: 3 });
    renderDialog();
    await chooseFile(csvFile(GOOD));
    fireEvent.click(await screen.findByRole("button", { name: /^import 2 items/i }));
    expect(await screen.findByText("Imported 1 item")).toBeInTheDocument();
    expect(screen.getByText(/1 skipped because they already exist/)).toBeInTheDocument();
    expect(screen.getByText(/2 batches were imported with an expiry date already in the past/)).toBeInTheDocument();
    expect(screen.getByText(/3 items used MRP as their cost price/)).toBeInTheDocument();
  });

  it("lists rows the server rejected, capped at the display limit", async () => {
    const rejected = Array.from({ length: 60 }, (_, i) => ({ index: i + 1, error: "FORM" }));
    const rows = Array.from({ length: 60 }, (_, i) => `Item ${i},Tablet,10`).join("\n");
    mock.current.rpcs.import_pharmacy_catalog = () => OK_RESULT(0, { rejected, rejected_count: 60 });
    renderDialog();
    await chooseFile(csvFile(`Item Name,Form,Pack Size\n${rows}`));
    fireEvent.click(await screen.findByRole("button", { name: /^import 60 items/i }));
    expect(await screen.findByText(/60 rows could not be saved/)).toBeInTheDocument();
    expect(screen.getAllByText(/Line \d+ · Item \d+: The form is not one of the allowed values/)).toHaveLength(50);
    expect(screen.getByText("Showing the first 50.")).toBeInTheDocument();
  });

  it("shows the server's reason when the import is refused", async () => {
    mock.current.rpcs.import_pharmacy_catalog = () => ({ data: { ok: false, error: "NOT_ELIGIBLE" }, error: null });
    renderDialog();
    await chooseFile(csvFile(GOOD));
    fireEvent.click(await screen.findByRole("button", { name: /^import 2 items/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Pro and Premium/);
  });

  it("explains the plan limit instead of offering the import when the clinic is not eligible", async () => {
    mock.current.rpcs.get_pharmacy_import_access = () => ({ data: { eligible: false, reason: "plan" }, error: null });
    renderDialog();
    expect(await screen.findByText(/Pro and Premium plans/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/csv file/i)).not.toBeInTheDocument();
  });

  it("tells a user without permission, and one whose access check failed", async () => {
    mock.current.rpcs.get_pharmacy_import_access = () => ({ data: { eligible: false, reason: "no_permission" }, error: null });
    const a = renderDialog();
    expect(await screen.findByText(/do not have permission/i)).toBeInTheDocument();
    a.unmount();

    mock.current.rpcs.get_pharmacy_import_access = () => ({ data: null, error: { message: "down" } });
    renderDialog();
    expect(await screen.findByText(/Could not check your import access/)).toBeInTheDocument();
  });

  it("turns migration mode on through the RPC and tells the page", async () => {
    renderDialog(false);
    fireEvent.click(await screen.findByRole("switch", { name: /running in parallel/i }));
    await waitFor(() => expect(onMigrationModeChange).toHaveBeenCalledWith(true));
    expect(mock.current.rpc).toHaveBeenCalledWith("set_pharmacy_migration_mode", { _on: true });
  });

  it("keeps the switch unchanged and shows an error when the RPC fails", async () => {
    mock.current.rpcs.set_pharmacy_migration_mode = () => ({ data: null, error: { message: "NOT_ALLOWED" } });
    renderDialog(false);
    fireEvent.click(await screen.findByRole("switch", { name: /running in parallel/i }));
    expect(await screen.findByText(/Could not change this setting/)).toBeInTheDocument();
    expect(onMigrationModeChange).not.toHaveBeenCalled();
  });
});
