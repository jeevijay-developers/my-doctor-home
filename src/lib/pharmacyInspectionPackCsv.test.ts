import { describe, expect, it } from "vitest";
import { buildInspectionPackCsv, type InspectionPackData } from "./pharmacyInspectionPackCsv";

const emptyData: InspectionPackData = {
  h1_register: [],
  ndps_register: [],
  stock_movements: [],
  license_details: null,
};

describe("buildInspectionPackCsv", () => {
  it("includes section headers even when every register is empty", () => {
    const csv = buildInspectionPackCsv(emptyData);
    expect(csv).toContain("Schedule H1 Register");
    expect(csv).toContain("NDPS Register");
    expect(csv).toContain("Stock Movement Log");
    expect(csv).toContain("No records in this period");
  });

  it("renders H1 rows with the prescriber snapshot and direction", () => {
    const csv = buildInspectionPackCsv({
      ...emptyData,
      h1_register: [
        {
          sale_id: "s1",
          event_at: "2026-11-01T10:30:00+00:00",
          direction: "dispensed",
          prescriber_name_snapshot: "Dr. A Sharma",
          prescriber_address_snapshot: "12 MG Road",
          patient_id: "p1",
          item_id: "i1",
          item_name: "Alprazolam 0.5mg",
          qty: 10,
        },
      ],
    });
    expect(csv).toContain("2026-11-01");
    expect(csv).toContain("dispensed");
    expect(csv).toContain("Dr. A Sharma");
    expect(csv).toContain("Alprazolam 0.5mg");
  });

  it("renders NDPS rows with the running balance (negative numbers are not escaped)", () => {
    const csv = buildInspectionPackCsv({
      ...emptyData,
      ndps_register: [
        {
          movement_id: "m1",
          event_at: "2026-11-03T08:00:00+00:00",
          movement_type: "sale",
          item_id: "i2",
          item_name: "Morphine 10mg",
          qty_delta: -10,
          running_balance: -7,
        },
      ],
    });
    expect(csv).toContain("Morphine 10mg,sale,-10,-7");
  });

  it("falls back to the item id when a stock movement has no item name", () => {
    const csv = buildInspectionPackCsv({
      ...emptyData,
      stock_movements: [
        { id: "x", created_at: "2026-11-04T01:00:00+00:00", item_id: "item-77", movement_type: "grn_receipt", qty_delta: 5, reason: null },
      ],
    });
    expect(csv).toContain("item-77");
    expect(csv).toContain("grn_receipt");
  });

  it("degrades missing license details to 'Not set' (null object and empty object)", () => {
    expect(buildInspectionPackCsv(emptyData)).toContain("Not set");
    const csv = buildInspectionPackCsv({ ...emptyData, license_details: {} });
    expect(csv).toContain("Pharmacy License Number,Not set");
  });

  it("prints real license values", () => {
    const csv = buildInspectionPackCsv({
      ...emptyData,
      license_details: { pharmacy_license_number: "LIC-1", pharmacy_license_expiry: "2027-01-01" },
    });
    expect(csv).toContain("Pharmacy License Number,LIC-1");
    expect(csv).toContain("Pharmacy License Expiry,2027-01-01");
  });

  it("escapes a value that looks like a spreadsheet formula", () => {
    const csv = buildInspectionPackCsv({
      ...emptyData,
      h1_register: [
        {
          sale_id: "s2",
          event_at: "2026-11-02T00:00:00+00:00",
          direction: "dispensed",
          prescriber_name_snapshot: "=SUM(A1:A9)",
          prescriber_address_snapshot: "",
          patient_id: null,
          item_id: "i2",
          item_name: "Diazepam 5mg",
          qty: 1,
        },
      ],
    });
    expect(csv).toContain("'=SUM(A1:A9)");
  });
});
