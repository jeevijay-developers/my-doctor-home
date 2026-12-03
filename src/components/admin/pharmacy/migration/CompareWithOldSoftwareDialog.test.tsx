import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createTableMock } from "@/test/tableMock";

const mock = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof createTableMock>, download: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return mock.current.client;
  },
}));
vi.mock("@/lib/pharmacy/inventoryList", async (orig) => ({
  ...(await orig<typeof import("@/lib/pharmacy/inventoryList")>()),
  downloadCsv: (...a: unknown[]) => mock.download(...a),
}));

import CompareWithOldSoftwareDialog from "./CompareWithOldSoftwareDialog";
import MigrationTools from "./MigrationTools";

const HEADER = "Item Name,Form,Pack Size,Batch Number,Expiry Date,MRP,Opening Stock Qty";
const OLD = `${HEADER}\nParacetamol 500,Tablet,10,B1,15/03/2027,50,10\nAmoxicillin 250,Capsule,10,A1,15/03/2027,80,6\nOnly Old,Tablet,10,O1,15/03/2027,20,4`;
const dbb = (o: Record<string, unknown>) => ({
  id: String(Math.random()), item_name: "Paracetamol 500", strength: null, form: "tablet", batch_number: "B1",
  expiry_date: "2027-03-15", mrp: 50, stock_qty: 10, ...o,
});
const MATCHING = [dbb({}), dbb({ item_name: "Amoxicillin 250", form: "capsule", batch_number: "A1", stock_qty: 6, mrp: 80 }), dbb({ item_name: "Only Old", batch_number: "O1", stock_qty: 4, mrp: 20 })];

const csvFile = (text: string) => new File([text], "old-closing-stock.csv", { type: "text/csv" });
const onOpenChange = vi.fn();
const onSwitchedOver = vi.fn();

const configure = (batches: unknown[], opts: { gstMissing?: number; licence?: Record<string, unknown> | null } = {}) => {
  mock.current = createTableMock();
  mock.current.tables.pharmacy_batches_v = (ops: [string, ...unknown[]][]) => {
    const r = ops.find((o) => o[0] === "range") as [string, number, number] | undefined;
    return { data: r ? batches.slice(r[1], r[2] + 1) : batches, error: null };
  };
  mock.current.tables.pharmacy_catalog_v = (ops: [string, ...unknown[]][]) => ({
    data: [], count: ops.some((o) => o[0] === "is") ? opts.gstMissing ?? 0 : 12, error: null,
  });
  mock.current.tables.pharmacy_settings = {
    data: opts.licence === undefined ? { dispensing_mode: "licensed_pharmacy", pharmacy_license_number: "KA-77", pharmacy_license_expiry: "2099-01-01" } : opts.licence,
  };
  mock.current.rpcs.set_pharmacy_migration_mode = () => ({ data: null, error: null });
};
const setup = (batches: unknown[], opts: { gstMissing?: number; licence?: Record<string, unknown> | null } = {}) => {
  configure(batches, opts);
  return render(<CompareWithOldSoftwareDialog open onOpenChange={onOpenChange} onSwitchedOver={onSwitchedOver} />);
};

const upload = async (text = OLD) => {
  const input = (await screen.findByLabelText(/closing stock csv/i)) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [csvFile(text)] } });
};
const switchButton = () => screen.getByRole("button", { name: /stop running in parallel/i });

describe("CompareWithOldSoftwareDialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the differences found against the live stock and offers them as CSV", async () => {
    setup([dbb({ stock_qty: 9 }), dbb({ item_name: "Only Doctylia", batch_number: "D1", stock_qty: 2 }), MATCHING[1]]);
    await upload();
    const result = await screen.findByRole("region", { name: /comparison result/i });
    expect(result).toHaveTextContent(/Items missing in Doctylia\s*1/);
    expect(result).toHaveTextContent(/Items only in Doctylia\s*1/);
    expect(result).toHaveTextContent(/Batches with different quantity\s*1/);
    expect(screen.getByText("Quantity differs")).toBeInTheDocument();
    expect(screen.getByText("Item missing in Doctylia")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /download differences/i }));
    expect(mock.download).toHaveBeenCalledTimes(1);
    expect(mock.download.mock.calls[0][0]).toBe("stock-comparison.csv");
    expect(String(mock.download.mock.calls[0][1])).toMatch(/Quantity differs,Paracetamol 500/);
  });

  it("reads Doctylia's stock past the 1000-row page limit", async () => {
    const many = Array.from({ length: 2300 }, (_, i) => dbb({ item_name: `Bulk ${i}`, batch_number: `X${i}` }));
    setup([...MATCHING, ...many]);
    await upload();
    const result = await screen.findByRole("region", { name: /comparison result/i });
    expect(result).toHaveTextContent(/Items only in Doctylia\s*2,?300/);
    expect(mock.current.opsOf("pharmacy_batches_v")).toHaveLength(3);
  });

  it("says so when nothing differs", async () => {
    setup(MATCHING);
    await upload();
    expect(await screen.findByText(/No differences found/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /download differences/i })).not.toBeInTheDocument();
  });

  it("rejects an unreadable file and a file with no stock rows", async () => {
    setup(MATCHING);
    await upload("Form,Pack Size\nTablet,10");
    expect(await screen.findByText(/Missing required column/)).toBeInTheDocument();
    await upload(`${HEADER}\nParacetamol 500,Tablet,10,,,,0`);
    expect(await screen.findByText(/No readable stock rows|Missing|no item rows/i)).toBeInTheDocument();
  });

  it("keeps the switch-over locked until a clean comparison, then ends the parallel run", async () => {
    setup(MATCHING);
    expect(await screen.findByText(/Run a comparison first/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/All active medicines have a GST rate/)).toBeInTheDocument());
    expect(switchButton()).toBeDisabled();

    await upload();
    await screen.findByText(/No differences found/);
    expect(screen.getByText(/No quantity differences in the last comparison/)).toBeInTheDocument();
    expect(screen.getByText(/Licence number saved/)).toBeInTheDocument();
    await waitFor(() => expect(switchButton()).toBeEnabled());
    fireEvent.click(switchButton());
    await waitFor(() => expect(onSwitchedOver).toHaveBeenCalledTimes(1));
    expect(mock.current.rpc).toHaveBeenCalledWith("set_pharmacy_migration_mode", { _on: false });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("blocks the switch-over on quantity differences unless the user overrides", async () => {
    setup([dbb({ stock_qty: 1 }), MATCHING[1], MATCHING[2]]);
    await upload();
    expect(await screen.findByText(/1 quantity difference in the last comparison/)).toBeInTheDocument();
    expect(switchButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /switch over anyway/i }));
    await waitFor(() => expect(switchButton()).toBeEnabled());
  });

  it("blocks on medicines without a GST rate and on a missing licence", async () => {
    setup(MATCHING, { gstMissing: 3, licence: { dispensing_mode: "licensed_pharmacy", pharmacy_license_number: null } });
    await upload();
    expect(await screen.findByText(/3 active medicines have no GST rate/)).toBeInTheDocument();
    expect(screen.getByText(/No licence number saved yet/)).toBeInTheDocument();
    expect(switchButton()).toBeDisabled();
  });

  it("shows an error and stays on the page when ending the parallel run fails", async () => {
    setup(MATCHING);
    mock.current.rpcs.set_pharmacy_migration_mode = () => ({ data: null, error: { message: "NOT_ALLOWED" } });
    await upload();
    await screen.findByText(/No differences found/);
    await waitFor(() => expect(switchButton()).toBeEnabled());
    fireEvent.click(switchButton());
    expect(await screen.findByText(/Could not end the parallel run/)).toBeInTheDocument();
    expect(onSwitchedOver).not.toHaveBeenCalled();
  });
});

describe("MigrationTools", () => {
  it("opens the comparison from a button", async () => {
    configure([]);
    render(<MigrationTools onSwitchedOver={onSwitchedOver} />);
    fireEvent.click(screen.getByRole("button", { name: /compare with old software/i }));
    expect(await screen.findByText(/Export today's batch-wise closing stock/)).toBeInTheDocument();
  });
});
