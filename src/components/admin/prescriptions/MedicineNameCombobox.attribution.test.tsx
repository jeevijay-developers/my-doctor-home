import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MedicineNameCombobox } from "./MedicineNameCombobox";

const m = vi.hoisted(() => ({ searchItems: vi.fn(), searchDrugs: vi.fn() }));
vi.mock("@/lib/pharmacy/rxStock", async () => {
  const actual = await vi.importActual<typeof import("@/lib/pharmacy/rxStock")>("@/lib/pharmacy/rxStock");
  return { ...actual, searchPharmacyForPrescribing: (...a: unknown[]) => m.searchItems(...a) };
});
vi.mock("@/lib/rx/drugMaster", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rx/drugMaster")>("@/lib/rx/drugMaster");
  return { ...actual, searchDrugMaster: (...a: unknown[]) => m.searchDrugs(...a) };
});

const ATTRIBUTION = "Drug data: NRCeS Common Drug Codes for India (CC BY 4.0)";
const catalogItem = {
  itemId: "item-1", name: "Dolo", strength: "650 mg", form: "tablet", genericName: "Paracetamol", scheduleClass: null,
  sellableQty: 20, nearestExpiry: null, expiring90Qty: 0, mrp: null,
};
const drug = { id: "d1", genericName: "Paracetamol", brandName: "Calpol", strength: "500 mg", form: "tablet", verified: true };

function Host(props: Partial<React.ComponentProps<typeof MedicineNameCombobox>>) {
  const [value, setValue] = useState("");
  return <MedicineNameCombobox value={value} onChange={setValue} doctorId="clinic-1" enabled placeholder="name" {...props} />;
}
const type = (text: string) => fireEvent.change(screen.getByPlaceholderText("name"), { target: { value: text } });

beforeEach(() => {
  m.searchItems.mockReset().mockResolvedValue([catalogItem]);
  m.searchDrugs.mockReset().mockResolvedValue([drug]);
});

describe("MedicineNameCombobox attribution", () => {
  it("shows the licence line with the drug list rows", async () => {
    render(<Host erx onPickDrug={vi.fn()} />);
    type("calp");
    await screen.findByText("Drug master");
    expect(screen.getByText(ATTRIBUTION)).toBeInTheDocument();
  });

  it("keeps the line out of the options, so it cannot be picked", async () => {
    const onPickDrug = vi.fn();
    render(<Host erx onPickDrug={onPickDrug} />);
    type("calp");
    await screen.findByText("Drug master");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getByText(ATTRIBUTION).closest("[role=option]")).toBeNull();
    fireEvent.click(screen.getByText(ATTRIBUTION));
    expect(onPickDrug).not.toHaveBeenCalled();
  });

  it("shows no line when the drug list has no rows", async () => {
    m.searchDrugs.mockResolvedValue([]);
    render(<Host erx onPickDrug={vi.fn()} />);
    type("dolo");
    await screen.findByRole("option", { name: /Dolo/ });
    expect(screen.queryByText(ATTRIBUTION)).toBeNull();
  });

  it("shows no line with erx off, even though the clinic catalog is listed", async () => {
    render(<Host onPickDrug={vi.fn()} />);
    type("dolo");
    await screen.findByRole("option", { name: /Dolo/ });
    expect(m.searchDrugs).not.toHaveBeenCalled();
    expect(screen.queryByText(ATTRIBUTION)).toBeNull();
  });
});
