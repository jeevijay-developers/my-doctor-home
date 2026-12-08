import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import RxDispenseChip from "./RxDispenseChip";

const r = (e: Parameters<typeof RxDispenseChip>[0]["entry"]) => render(<MemoryRouter><RxDispenseChip entry={e} /></MemoryRouter>);

describe("RxDispenseChip", () => {
  it("shows nothing for a prescription that was never dispensed", () => {
    const { container } = r(undefined);
    expect(container).toBeEmptyDOMElement();
  });
  it("shows Dispensed", () => {
    r({ state: "full", sale_id: "s1", unpaid: false });
    expect(screen.getByText("Dispensed")).toBeInTheDocument();
    expect(screen.queryByText("Payment due")).toBeNull();
  });
  it("shows Partly dispensed and a payment-due flag", () => {
    r({ state: "partial", sale_id: "s1", unpaid: true });
    expect(screen.getByText("Partly dispensed")).toBeInTheDocument();
    expect(screen.getByText("Payment due")).toBeInTheDocument();
  });
});
