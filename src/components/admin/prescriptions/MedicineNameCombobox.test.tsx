import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MedicineNameCombobox } from "./MedicineNameCombobox";
import { MedicinesEditor } from "./MedicinesEditor";
import { emptyMedicineFormItem, type MedicineFormItem } from "./rxShared";

const D = "11111111-1111-4111-8111-111111111111";
const m = vi.hoisted(() => ({
  erx: false,
  pharmacy: true,
  searchItems: vi.fn(),
  searchDrugs: vi.fn(),
  itemMaster: vi.fn(),
  stockArgs: vi.fn(),
  outOfStock: false,
  subs: vi.fn(),
}));

vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: m.erx, loading: false }) }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "clinic-1" } }) }));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: m.pharmacy }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/pharmacy/rxStock", async () => {
  const actual = await vi.importActual<typeof import("@/lib/pharmacy/rxStock")>("@/lib/pharmacy/rxStock");
  return {
    ...actual,
    searchPharmacyForPrescribing: (...a: unknown[]) => m.searchItems(...a),
    useRxStock: (...a: unknown[]) => {
      m.stockArgs(...a);
      return m.outOfStock
        ? ({ get: () => ({ inputName: "x", itemId: "item-1", name: "Dolo", sellableQty: 0, matchKind: "exact" }) } as unknown as Map<string, never>)
        : new Map();
    },
    getPharmacySubstitutes: (...a: unknown[]) => m.subs(...a),
  };
});
vi.mock("@/lib/rx/drugMaster", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rx/drugMaster")>("@/lib/rx/drugMaster");
  return {
    ...actual,
    searchDrugMaster: (...a: unknown[]) => m.searchDrugs(...a),
    getPharmacyItemMaster: (...a: unknown[]) => m.itemMaster(...a),
  };
});
Element.prototype.scrollIntoView = vi.fn();

const catalogItem = {
  itemId: "item-1", name: "Dolo", strength: "650 mg", form: "tablet", genericName: "Paracetamol", scheduleClass: null,
  sellableQty: 20, nearestExpiry: null, expiring90Qty: 0, mrp: null,
};
const masterDrug = { id: D, genericName: "Paracetamol", brandName: "Calpol", composition: null, strength: "500 mg", form: "Tablet", scheduleClass: null, verified: true, therapeuticClass: null, isNlem: false };

beforeEach(() => {
  m.erx = false; m.pharmacy = true;
  m.searchItems.mockReset().mockResolvedValue([catalogItem]);
  m.searchDrugs.mockReset().mockResolvedValue([masterDrug]);
  m.itemMaster.mockReset().mockResolvedValue([]);
  m.stockArgs.mockReset();
  m.outOfStock = false; m.subs.mockReset();
});

function Host(props: Partial<React.ComponentProps<typeof MedicineNameCombobox>>) {
  const [value, setValue] = useState("");
  const { onChange, ...rest } = props;
  return <MedicineNameCombobox value={value} onChange={(v) => { onChange?.(v); setValue(v); }} doctorId="clinic-1" enabled placeholder="name" {...rest} />;
}
const type = (text: string) => fireEvent.change(screen.getByPlaceholderText("name"), { target: { value: text } });

describe("MedicineNameCombobox drug master group", () => {
  it("with erx off shows only the clinic catalog and never asks the drug master", async () => {
    render(<Host onPickDrug={vi.fn()} />);
    type("dolo");
    expect(await screen.findByRole("option", { name: /Dolo 650 mg/ })).toBeInTheDocument();
    expect(m.searchDrugs).not.toHaveBeenCalled();
    expect(screen.queryByText("Drug master")).toBeNull();
  });

  it("with erx off a catalog pick only sets the text, as before", async () => {
    const onChange = vi.fn(); const onPickItem = vi.fn();
    render(<Host onChange={onChange} onPickItem={onPickItem} />);
    type("dolo");
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    expect(onChange).toHaveBeenCalledWith("Dolo 650 mg");
    expect(onPickItem).not.toHaveBeenCalled();
  });

  it("with erx on shows a Drug master group after the clinic catalog", async () => {
    render(<Host erx onPickDrug={vi.fn()} />);
    type("calp");
    expect(await screen.findByText("Drug master")).toBeInTheDocument();
    expect(screen.getByText("Clinic catalog")).toBeInTheDocument();
    expect(m.searchDrugs).toHaveBeenCalledWith("clinic-1", "calp");
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Dolo 650 mg");
    expect(options[1]).toHaveTextContent("Calpol 500 mg");
  });

  it("picking a master drug hands up the patch and does not type into the name", async () => {
    const onChange = vi.fn(); const onPickDrug = vi.fn();
    render(<Host erx onChange={onChange} onPickDrug={onPickDrug} />);
    type("calp");
    fireEvent.click(await screen.findByRole("option", { name: /Calpol 500 mg/ }));
    expect(onPickDrug).toHaveBeenCalledWith({ drug_id: D, generic: "Paracetamol", name: "Calpol", strength: "500 mg", unit: "tablet" });
    expect(onChange).toHaveBeenCalledTimes(1); // only the typing
  });

  it("with erx on a catalog pick goes to onPickItem", async () => {
    const onChange = vi.fn(); const onPickItem = vi.fn();
    render(<Host erx onChange={onChange} onPickDrug={vi.fn()} onPickItem={onPickItem} />);
    type("dolo");
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    expect(onPickItem).toHaveBeenCalledWith(catalogItem);
    expect(onChange).toHaveBeenCalledTimes(1); // only the typing
  });

  it("the master group still works when the clinic catalog search fails, and the other way round", async () => {
    m.searchItems.mockRejectedValue(new Error("x"));
    const { unmount } = render(<Host erx onPickDrug={vi.fn()} />);
    type("calp");
    expect(await screen.findByRole("option", { name: /Calpol/ })).toBeInTheDocument();
    unmount();
    m.searchItems.mockResolvedValue([catalogItem]); m.searchDrugs.mockRejectedValue(new Error("x"));
    render(<Host erx onPickDrug={vi.fn()} />);
    type("dolo");
    expect(await screen.findByRole("option", { name: /Dolo/ })).toBeInTheDocument();
  });

  it("with erx on and no pharmacy access only the master is searched", async () => {
    render(<Host erx enabled={false} onPickDrug={vi.fn()} />);
    type("calp");
    expect(await screen.findByRole("option", { name: /Calpol/ })).toBeInTheDocument();
    expect(m.searchItems).not.toHaveBeenCalled();
  });

  it("is a plain input with no network when neither source is on", () => {
    render(<Host enabled={false} />);
    expect(screen.getByPlaceholderText("name")).not.toHaveAttribute("role", "combobox");
    type("calp");
    expect(m.searchItems).not.toHaveBeenCalled();
    expect(m.searchDrugs).not.toHaveBeenCalled();
  });
});

// ---- the same pick flowing through the medicine rows -------------------------------------------

const blank = (): MedicineFormItem => ({ ...emptyMedicineFormItem(), durationDays: "5" });

function Editor({ start = [blank()], spy }: { start?: MedicineFormItem[]; spy?: (rows: MedicineFormItem[]) => void }) {
  const [items, setItems] = useState(start);
  return <MedicinesEditor items={items} onChange={(n) => { spy?.(n); setItems(n); }} />;
}
const rowsOf = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as MedicineFormItem[];
const nameBox = () => screen.getByPlaceholderText("e.g. Paracetamol");
const strengthBox = () => screen.getByPlaceholderText("e.g. 500 mg");
const pickMaster = async () => {
  fireEvent.change(nameBox(), { target: { value: "calp" } });
  fireEvent.click(await screen.findByRole("option", { name: /Calpol 500 mg/ }));
};

describe("MedicinesEditor drug link", () => {
  it("with erx off nothing is searched in the drug master", async () => {
    render(<Editor />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    await screen.findByRole("option", { name: /Dolo 650 mg/ });
    expect(m.searchDrugs).not.toHaveBeenCalled();
    expect(m.itemMaster).not.toHaveBeenCalled();
    expect(screen.queryByText("Drug master")).toBeNull();
  });

  it("a master pick sets drug_id, generic, strength and unit on the line", async () => {
    m.erx = true;
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    await pickMaster();
    expect(rowsOf(spy)[0]).toMatchObject({ name: "Calpol", strength: "500 mg", unit: "tablet", drug_id: D, generic: "Paracetamol", durationDays: "5" });
    expect(screen.getByRole("button", { name: "Use generic name" })).toBeInTheDocument();
  });

  it("editing the name removes drug_id and generic together", async () => {
    m.erx = true;
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    await pickMaster();
    fireEvent.change(nameBox(), { target: { value: "Azithral" } });
    expect(rowsOf(spy)[0]).toMatchObject({ name: "Azithral", strength: "500 mg", unit: "tablet", drug_id: "", generic: "" });
    expect(screen.queryByRole("button", { name: "Use generic name" })).toBeNull();
  });

  it("editing the strength removes drug_id and generic together, and a later name edit leaves nothing stale", async () => {
    m.erx = true;
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    await pickMaster();
    fireEvent.change(strengthBox(), { target: { value: "650 mg" } });
    expect(rowsOf(spy)[0]).toMatchObject({ strength: "650 mg", unit: "tablet", drug_id: "", generic: "" });
    fireEvent.change(nameBox(), { target: { value: "Azithral" } });
    expect(rowsOf(spy)[0]).toMatchObject({ drug_id: "", generic: "" });
  });

  it("the same edits unlink the line with erx off (the access flag may still be loading)", () => {
    const spy = vi.fn();
    const linked = { ...blank(), name: "Calpol", strength: "500 mg", drug_id: D, generic: "Paracetamol" };
    render(<Editor start={[linked]} spy={spy} />);
    fireEvent.change(strengthBox(), { target: { value: "650 mg" } });
    expect(rowsOf(spy)[0]).toMatchObject({ drug_id: "", generic: "" });
  });

  it("Use generic name renames the line and keeps its link", async () => {
    m.erx = true;
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    await pickMaster();
    fireEvent.click(screen.getByRole("button", { name: "Use generic name" }));
    expect(rowsOf(spy)[0]).toMatchObject({ name: "Paracetamol", strength: "500 mg", drug_id: D, generic: "Paracetamol" });
    expect(screen.queryByRole("button", { name: "Use generic name" })).toBeNull();
  });

  it("a stored line with a drug id and a generic offers Use generic name, and shows nothing with erx off", () => {
    const stored = { ...blank(), name: "Calpol", strength: "500 mg", drug_id: D, generic: "Paracetamol" };
    m.erx = true;
    const { unmount } = render(<Editor start={[stored]} />);
    expect(screen.getByRole("button", { name: "Use generic name" })).toBeInTheDocument();
    unmount();
    m.erx = false;
    render(<Editor start={[stored]} />);
    expect(screen.queryByRole("button", { name: "Use generic name" })).toBeNull();
  });

  it("a catalog pick links the drug once the answer arrives", async () => {
    m.erx = true;
    m.itemMaster.mockResolvedValue([{ itemId: "item-1", masterDrugId: D, genericName: "Paracetamol" }]);
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    await waitFor(() => expect(rowsOf(spy)[0]).toMatchObject({ name: "Dolo 650 mg", strength: "650 mg", drug_id: D, generic: "Paracetamol" }));
    expect(m.itemMaster).toHaveBeenCalledWith("clinic-1", ["item-1"]);
    // the doctor can keep typing the strength afterwards: that unlinks, nothing else
    fireEvent.change(strengthBox(), { target: { value: "500 mg" } });
    expect(rowsOf(spy)[0]).toMatchObject({ drug_id: "", generic: "", name: "Dolo 650 mg" });
  });

  it("a catalog pick with no master link sets no id and keeps a unit chosen by hand", async () => {
    m.erx = true;
    const spy = vi.fn();
    render(<Editor start={[{ ...blank(), unit: "units", dose_amount: "10" }]} spy={spy} />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    await waitFor(() => expect(m.itemMaster).toHaveBeenCalled());
    expect(rowsOf(spy)[0]).toMatchObject({ drug_id: "", generic: "", unit: "units", dose_amount: "10" });
  });

  it("a late catalog answer is ignored when the doctor changed the strength meanwhile", async () => {
    m.erx = true;
    let resolve!: (v: unknown) => void;
    m.itemMaster.mockReturnValue(new Promise((r) => { resolve = r; }));
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    fireEvent.change(strengthBox(), { target: { value: "500 mg" } });
    await act(async () => { resolve([{ itemId: "item-1", masterDrugId: D, genericName: "Paracetamol" }]); });
    expect(rowsOf(spy)[0]).toMatchObject({ strength: "500 mg", drug_id: "", generic: "" });
  });

  it("an erx-off catalog pick never asks for the master link", async () => {
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    expect(rowsOf(spy)[0]).toMatchObject({ name: "Dolo 650 mg", strength: "" });
    expect(m.itemMaster).not.toHaveBeenCalled();
  });

  it("stock is looked up by id for linked lines and by text for the others (erx on), all by text with erx off", () => {
    const linked = { ...blank(), name: "Calpol", strength: "500 mg", drug_id: D, generic: "Paracetamol" };
    const plain = { ...blank(), name: "Crocin" };
    m.erx = true;
    const { unmount } = render(<Editor start={[linked, plain]} />);
    expect(m.stockArgs).toHaveBeenLastCalledWith("clinic-1", ["Crocin"], true, [D]);
    unmount();
    m.stockArgs.mockClear();
    m.erx = false;
    render(<Editor start={[linked, plain]} />);
    expect(m.stockArgs).toHaveBeenLastCalledWith("clinic-1", ["Calpol", "Crocin"], true, []);
  });

  it("after the link is dropped the stock lookup goes back to the text", async () => {
    m.erx = true;
    render(<Editor start={[{ ...blank(), name: "Calpol", strength: "500 mg", drug_id: D, generic: "Paracetamol" }]} />);
    fireEvent.change(strengthBox(), { target: { value: "650 mg" } });
    expect(m.stockArgs).toHaveBeenLastCalledWith("clinic-1", ["Calpol"], true, []);
  });
});

describe("MedicinesEditor substitute and unmount", () => {
  const sub = (strength: string) => ({
    itemId: "item-2", name: "Calpol", strength, form: "tablet", genericName: "Paracetamol", scheduleClass: null,
    sellableQty: 9, nearestExpiry: null, expiring90Qty: 0, mrp: null,
  });
  const useSub = async () => {
    fireEvent.click(screen.getByRole("button", { name: /Substitutes for/ }));
    await screen.findByText(/Calpol/);
    fireEvent.click(screen.getByRole("button", { name: "Use this instead" }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm: use Calpol/ }));
  };
  const setup = (start: MedicineFormItem) => {
    m.erx = true; m.outOfStock = true;
    m.itemMaster.mockResolvedValue([{ itemId: "item-2", masterDrugId: D, genericName: "Paracetamol" }]);
    const spy = vi.fn();
    render(<Editor start={[start]} spy={spy} />);
    return spy;
  };

  it("a substitute with the same strength is linked", async () => {
    m.subs.mockResolvedValue([sub("650 mg")]);
    const spy = setup({ ...blank(), name: "Dolo 650 mg", strength: "650 mg" });
    await useSub();
    await waitFor(() => expect(rowsOf(spy)[0]).toMatchObject({ name: "Calpol 650 mg", strength: "650 mg", drug_id: D }));
  });

  it("a substitute on a blank strength fills it and links", async () => {
    m.subs.mockResolvedValue([sub("650 mg")]);
    const spy = setup({ ...blank(), name: "Dolo 650 mg", strength: "" });
    await useSub();
    await waitFor(() => expect(rowsOf(spy)[0]).toMatchObject({ name: "Calpol 650 mg", strength: "650 mg", drug_id: D }));
  });

  it("a substitute on a different strength keeps the typed strength and gets no id", async () => {
    m.subs.mockResolvedValue([sub("650 mg")]);
    const spy = setup({ ...blank(), name: "Dolo 650 mg", strength: "500 mg" });
    await useSub();
    await act(async () => { await Promise.resolve(); });
    expect(rowsOf(spy)[0]).toMatchObject({ name: "Calpol 650 mg", strength: "500 mg", drug_id: "", generic: "" });
    expect(m.itemMaster).not.toHaveBeenCalled();
  });

  it("with erx off a substitute changes only the name and asks nothing", async () => {
    m.subs.mockResolvedValue([sub("650 mg")]);
    m.outOfStock = true;
    const spy = vi.fn();
    render(<Editor start={[{ ...blank(), name: "Dolo 650", strength: "" }]} spy={spy} />);
    await useSub();
    await act(async () => { await Promise.resolve(); });
    expect(rowsOf(spy)[0]).toMatchObject({ name: "Calpol 650 mg", strength: "" });
    expect(m.itemMaster).not.toHaveBeenCalled();
  });

  it("a catalog item with no strength is not linked", async () => {
    m.erx = true;
    m.itemMaster.mockResolvedValue([{ itemId: "item-1", masterDrugId: D, genericName: "Paracetamol" }]);
    m.searchItems.mockResolvedValue([{ ...catalogItem, strength: null }]);
    const spy = vi.fn();
    render(<Editor spy={spy} />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    fireEvent.click(await screen.findByRole("option", { name: /Dolo/ }));
    await act(async () => { await Promise.resolve(); });
    expect(m.itemMaster).not.toHaveBeenCalled();
  });

  it("a late catalog answer after the editor is gone does not call onChange", async () => {
    m.erx = true;
    let resolve!: (v: unknown) => void;
    m.itemMaster.mockReturnValue(new Promise((r) => { resolve = r; }));
    const spy = vi.fn();
    const { unmount } = render(<Editor spy={spy} />);
    fireEvent.change(nameBox(), { target: { value: "dolo" } });
    fireEvent.click(await screen.findByRole("option", { name: /Dolo 650 mg/ }));
    const calls = spy.mock.calls.length;
    unmount();
    await act(async () => { resolve([{ itemId: "item-1", masterDrugId: D, genericName: "Paracetamol" }]); });
    expect(spy.mock.calls.length).toBe(calls);
  });
});
