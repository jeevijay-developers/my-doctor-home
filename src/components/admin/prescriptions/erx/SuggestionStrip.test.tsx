import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import SuggestionStrip from "./SuggestionStrip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import QuickAddPanel from "./QuickAddPanel";
import { MedicinesEditor } from "../MedicinesEditor";
import { clearUsualCache, usualKey } from "@/lib/rx/usual";
import { emptyMedicineFormItem, type MedicineFormItem } from "../rxShared";

const log = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rx/events", () => ({ logErxEvent: log }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/useErxAccess", () => ({ useErxAccess: () => ({ enabled: true, loading: false }) }));
vi.mock("@/hooks/usePharmacyAccess", () => ({ usePharmacyAccess: () => ({ visible: false }) }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "doc-1" }, role: "owner", myPractitionerId: null, authUserId: "u-1", can: () => true }),
}));
vi.mock("@/hooks/usePractitioners", () => ({
  usePractitioners: () => ({ isMulti: false, loading: false, active: [], bookable: [], practitioners: [], byId: () => undefined }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
Element.prototype.scrollIntoView = vi.fn();

const items = [
  { id: "a", label: "Dolo 650", medKey: "dolo 650" },
  { id: "b", label: "Pan 40" },
  { id: "c", label: "Azee 500" },
];

const setup = () => {
  const onAccept = vi.fn(), onDismiss = vi.fn(), onUndo = vi.fn();
  render(
    <div>
      <input placeholder="e.g. Paracetamol" />
      <SuggestionStrip items={items} onAccept={onAccept} onDismiss={onDismiss} onUndo={onUndo} context="favourite" label="Favourites" />
    </div>,
  );
  const chip = (n: string) => screen.getByRole("button", { name: `Add ${n}` });
  return { onAccept, onDismiss, onUndo, chip };
};
const key = (el: Element, k: string, o: object = {}) => fireEvent.keyDown(el, { key: k, ...o });

describe("SuggestionStrip", () => {
  beforeEach(() => vi.clearAllMocks());

  it("pre-selects nothing, has no accept-all and one tab stop", () => {
    const { chip, onAccept } = setup();
    expect(onAccept).not.toHaveBeenCalled();
    expect(screen.queryByText(/all/i)).toBeNull();
    expect(chip("Dolo 650")).toHaveAttribute("tabindex", "0");
    expect(chip("Pan 40")).toHaveAttribute("tabindex", "-1");
    expect(document.querySelectorAll('[aria-pressed="true"],[aria-selected="true"]')).toHaveLength(0);
  });

  it("moves with Left and Right and wraps", () => {
    const { chip } = setup();
    chip("Dolo 650").focus();
    key(chip("Dolo 650"), "ArrowRight");
    expect(chip("Pan 40")).toHaveFocus();
    expect(chip("Pan 40")).toHaveAttribute("tabindex", "0");
    key(chip("Pan 40"), "ArrowLeft");
    key(chip("Dolo 650"), "ArrowLeft");
    expect(chip("Azee 500")).toHaveFocus();
    key(chip("Azee 500"), "ArrowRight");
    expect(chip("Dolo 650")).toHaveFocus();
  });

  it("accepts with Enter and Space, logs it and announces it", () => {
    const { chip, onAccept } = setup();
    key(chip("Dolo 650"), "Enter");
    expect(onAccept).toHaveBeenLastCalledWith("a");
    key(chip("Pan 40"), " ");
    expect(onAccept).toHaveBeenLastCalledWith("b");
    expect(log).toHaveBeenCalledWith("suggestion_accepted", { med_key: "dolo 650", context: "favourite" });
    expect(log).toHaveBeenCalledWith("suggestion_accepted", { med_key: "b", context: "favourite" });
    expect(screen.getByRole("status")).toHaveTextContent("Added Pan 40");
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });

  it("a click accepts too", () => {
    const { chip, onAccept } = setup();
    fireEvent.click(chip("Azee 500"));
    expect(onAccept).toHaveBeenCalledWith("c");
  });

  it("dismisses with Backspace and Delete, keeps them hidden and moves focus on", async () => {
    const { chip, onDismiss } = setup();
    chip("Pan 40").focus();
    key(chip("Pan 40"), "Backspace");
    await act(async () => {});
    expect(onDismiss).toHaveBeenCalledWith("b");
    expect(log).toHaveBeenCalledWith("suggestion_rejected", { med_key: "b", context: "favourite" });
    expect(screen.queryByRole("button", { name: "Add Pan 40" })).toBeNull();
    expect(chip("Azee 500")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Dismissed Pan 40");
    key(chip("Azee 500"), "Delete");
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Add Azee 500" })).toBeNull();
    expect(chip("Dolo 650")).toHaveFocus();
  });

  it("dismissing the last chip keeps an Undo button, with focus, that brings it back", () => {
    const { chip } = setup();
    key(chip("Dolo 650"), "Delete");
    key(chip("Pan 40"), "Delete");
    key(chip("Azee 500"), "Delete");
    expect(screen.queryByRole("toolbar")).toBeNull();
    const undo = screen.getByRole("button", { name: /undo dismissal of azee 500/i });
    expect(undo).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Dismissed Azee 500. Press Control Z to undo.");
    key(undo, "z", { ctrlKey: true });
    expect(chip("Azee 500")).toBeInTheDocument();
    expect(chip("Azee 500")).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^undo/i })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Restored Azee 500");
    // the button works with a click as well
    key(chip("Azee 500"), "Delete");
    fireEvent.click(screen.getByRole("button", { name: /undo dismissal/i }));
    expect(chip("Azee 500")).toBeInTheDocument();
  });

  it("renders nothing only when there are no items at all", () => {
    const { container } = render(<SuggestionStrip items={[]} onAccept={vi.fn()} onDismiss={vi.fn()} context="x" label="L" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("an accept that added nothing is not logged, announced or undoable", () => {
    const onUndo = vi.fn();
    render(<SuggestionStrip items={items} onAccept={() => false} onDismiss={vi.fn()} onUndo={onUndo} context="favourite" label="F" />);
    const c = screen.getByRole("button", { name: "Add Dolo 650" });
    key(c, "Enter");
    expect(log).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("");
    key(c, "z", { ctrlKey: true });
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("without an undo handler an accept is not announced as undoable and Ctrl+Z does nothing", () => {
    render(<SuggestionStrip items={items} onAccept={vi.fn()} onDismiss={vi.fn()} context="favourite" label="F" />);
    const c = screen.getByRole("button", { name: "Add Dolo 650" });
    key(c, "Enter");
    expect(screen.getByRole("status")).toHaveTextContent("Added Dolo 650.");
    expect(screen.getByRole("status")).not.toHaveTextContent(/undo/i);
    key(c, "z", { ctrlKey: true });
    expect(screen.getByRole("status")).not.toHaveTextContent(/undid/i);
  });

  it("says so when an undo could not be done", () => {
    render(<SuggestionStrip items={items} onAccept={vi.fn()} onDismiss={vi.fn()} onUndo={() => false} context="favourite" label="F" />);
    const c = screen.getByRole("button", { name: "Add Dolo 650" });
    key(c, "Enter");
    key(c, "z", { ctrlKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Could not undo adding Dolo 650");
  });

  it("Ctrl+Z restores the last dismissal, once", () => {
    const { chip, onUndo } = setup();
    key(chip("Pan 40"), "Delete");
    key(chip("Dolo 650"), "z", { ctrlKey: true });
    expect(chip("Pan 40")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Restored Pan 40");
    key(chip("Pan 40"), "Delete");
    key(chip("Dolo 650"), "z", { ctrlKey: true });
    key(chip("Dolo 650"), "z", { ctrlKey: true }); // nothing left to undo
    expect(screen.getByRole("status")).toHaveTextContent("Restored Pan 40");
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("Ctrl+Z after an accept calls onUndo once", () => {
    const { chip, onUndo } = setup();
    key(chip("Dolo 650"), "Enter");
    key(chip("Dolo 650"), "z", { ctrlKey: true });
    key(chip("Dolo 650"), "z", { ctrlKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Undid adding Dolo 650");
  });

  it("only the last action can be undone", () => {
    const { chip, onUndo } = setup();
    key(chip("Pan 40"), "Delete");
    key(chip("Dolo 650"), "Enter");
    key(chip("Dolo 650"), "z", { ctrlKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Add Pan 40" })).toBeNull();
  });

  it("Escape returns focus to the medicine name input", () => {
    const { chip } = setup();
    chip("Pan 40").focus();
    key(chip("Pan 40"), "Escape");
    expect(screen.getByPlaceholderText("e.g. Paracetamol")).toHaveFocus();
  });

  it("Escape with no medicine name input on screen still does not close the dialog and focuses Add Medicine", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>New prescription</DialogTitle>
          <DialogDescription>Form</DialogDescription>
          <button type="button">Add Medicine</button>
          <SuggestionStrip items={items} onAccept={vi.fn()} onDismiss={vi.fn()} onUndo={vi.fn()} context="favourite" label="Favourites" />
        </DialogContent>
      </Dialog>,
    );
    const c = screen.getByRole("button", { name: "Add Pan 40" });
    c.focus();
    key(c, "Escape");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add Medicine" })).toHaveFocus();
  });

  it("while suspended, a dismissal is not offered for undo", () => {
    const { rerender } = render(
      <div><input placeholder="e.g. Paracetamol" />
        <SuggestionStrip items={items} onAccept={vi.fn()} onDismiss={vi.fn()} context="recent" label="Recent" /></div>,
    );
    key(screen.getByRole("button", { name: "Add Dolo 650" }), "Delete");
    rerender(
      <div><input placeholder="e.g. Paracetamol" />
        <SuggestionStrip items={items} onAccept={vi.fn()} onDismiss={vi.fn()} suspended context="recent" label="Recent" /></div>,
    );
    expect(screen.queryByRole("button", { name: /undo/i })).toBeNull();
  });

  it("Escape inside a dialog returns focus and does not close the dialog", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>New prescription</DialogTitle>
          <DialogDescription>Form</DialogDescription>
          <input placeholder="e.g. Paracetamol" />
          <SuggestionStrip items={items} onAccept={vi.fn()} onDismiss={vi.fn()} onUndo={vi.fn()} context="favourite" label="Favourites" />
        </DialogContent>
      </Dialog>,
    );
    const c = screen.getByRole("button", { name: "Add Pan 40" });
    c.focus();
    key(c, "Escape");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("e.g. Paracetamol")).toHaveFocus();
    // Escape elsewhere in the dialog still closes it
    key(screen.getByPlaceholderText("e.g. Paracetamol"), "Escape");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("Recent medicines strip in MedicinesEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearUsualCache();
    vi.useFakeTimers();
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "get_rx_medicine_stats") {
        return { data: (args._keys as string[]).map((k) => ({ med_key: k, uses: 3, last_used: "2026-12-20", usual: { morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" } })), error: null };
      }
      if (fn === "get_recent_medicines") {
        return { data: [
          { med_key: "dolo 650 mg", name: "Dolo", strength: "650 mg", drug_id: null, uses: 5, last_used: "2026-12-20", score: 7 },
          { med_key: "pan 40 mg", name: "Pan", strength: "40 mg", drug_id: null, uses: 3, last_used: "2026-12-19", score: 4 },
        ], error: null };
      }
      return { data: null, error: null };
    });
  });
  afterEach(() => vi.useRealTimers());

  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
  const Editor = () => {
    const [rows, setRows] = useState<MedicineFormItem[]>([]);
    return (<><MedicinesEditor items={rows} onChange={setRows} /><output aria-label="rows">{JSON.stringify(rows.filter((r) => r.name).map((r) => r.name))}</output></>);
  };

  it("moves, accepts, logs, and Ctrl+Z puts the blank row back after the list went away", async () => {
    render(<Editor />);
    await settle();
    const dolo = screen.getByRole("button", { name: "Add Dolo 650 mg" });
    dolo.focus();
    key(dolo, "ArrowRight");
    expect(screen.getByRole("button", { name: "Add Pan 40 mg" })).toHaveFocus();
    key(screen.getByRole("button", { name: "Add Dolo 650 mg" }), "Enter");
    await settle();
    expect(screen.getByLabelText("rows")).toHaveTextContent('["Dolo"]');
    expect(log).toHaveBeenCalledWith("suggestion_accepted", { med_key: "dolo 650 mg", context: "recent" });
    expect(screen.queryByRole("region", { name: "Recent medicines" })).toBeNull();
    const undo = screen.getByRole("button", { name: /undo add of dolo 650 mg/i });
    expect(undo).toHaveFocus();
    key(undo, "z", { ctrlKey: true });
    await settle();
    expect(screen.getByLabelText("rows")).toHaveTextContent("[]");
    expect(screen.getByRole("button", { name: "Add Dolo 650 mg" })).toBeInTheDocument();
    expect(screen.getAllByRole("status").map((n) => n.textContent).join("|")).toContain("Undid adding Dolo 650 mg");
  });

  it("Ctrl+Z does not throw away a dose the doctor edited after the chip added the line", async () => {
    render(<Editor />);
    await settle();
    key(screen.getByRole("button", { name: "Add Dolo 650 mg" }), "Enter");
    await settle();
    fireEvent.change(screen.getByDisplayValue("5"), { target: { value: "9" } });
    const undo = screen.getByRole("button", { name: /undo add of dolo 650 mg/i });
    key(undo, "z", { ctrlKey: true });
    await settle();
    expect(screen.getByLabelText("rows")).toHaveTextContent('["Dolo"]');
    expect(screen.getAllByRole("status").map((n) => n.textContent).join("|")).toContain("Could not undo adding Dolo 650 mg");
  });

  it("another doctor's list never shows the previous doctor's chips", async () => {
    const Switch = () => {
      const [doc, setDoc] = useState<string | null>("pr-a");
      const [rows, setRows] = useState<MedicineFormItem[]>([]);
      return (<><button type="button" onClick={() => setDoc("pr-b")}>switch</button><MedicinesEditor items={rows} onChange={setRows} practitionerId={doc} /></>);
    };
    const base = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
      fn === "get_recent_medicines" && args._practitioner_id === "pr-b" ? { data: [], error: null } : base(fn, args));
    render(<Switch />);
    await settle();
    expect(screen.getByRole("button", { name: "Add Dolo 650 mg" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "switch" }));
    await settle();
    expect(screen.queryByRole("button", { name: "Add Dolo 650 mg" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Recent medicines" })).toBeNull();
  });

  it("dismisses with Delete, logs a rejection and keeps it hidden", async () => {
    render(<Editor />);
    await settle();
    key(screen.getByRole("button", { name: "Add Pan 40 mg" }), "Delete");
    await settle();
    expect(log).toHaveBeenCalledWith("suggestion_rejected", { med_key: "pan 40 mg", context: "recent" });
    expect(screen.queryByRole("button", { name: "Add Pan 40 mg" })).toBeNull();
    key(screen.getByRole("button", { name: "Add Dolo 650 mg" }), "z", { ctrlKey: true });
    expect(screen.getByRole("button", { name: "Add Pan 40 mg" })).toBeInTheDocument();
  });
});

describe("Favourites strip in QuickAddPanel", () => {
  beforeEach(() => vi.clearAllMocks());
  const fav = { id: "f1", practitioner_id: null, label: "Dolo 650", use_count: 1, line: { name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api: any = {
    favorites: [fav], sets: [], loading: false, canWrite: false, canClinicWide: false, practitionerId: null, canDelete: () => false,
    addFavorite: vi.fn(), addSet: vi.fn(), removeFavorite: vi.fn(), removeSet: vi.fn(), markUsed: vi.fn(),
  };
  const form = { date: "2026-12-24", advice: "", diet_advice: "", lifestyle_advice: "", follow_up_date: "" };

  it("a favourite already on the slip is handed to the form but not logged as an accept", () => {
    const onAdd = vi.fn();
    const onSlip: MedicineFormItem = { ...emptyMedicineFormItem(), name: "Dolo", strength: "650 mg", durationDays: "5", morning: true, evening: true };
    render(<QuickAddPanel api={api} medicines={[onSlip]} form={form} onAddFavorite={onAdd} onApplySet={vi.fn()} />);
    key(screen.getByRole("button", { name: "Add Dolo 650" }), "Enter");
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs the normalised medicine key, not the caption", () => {
    render(<QuickAddPanel api={{ ...api, favorites: [{ ...fav, label: "Dolo 650 Mg" }] }} medicines={[]} form={form} onAddFavorite={vi.fn()} onApplySet={vi.fn()} />);
    const chip = () => screen.getByRole("button", { name: "Add Dolo 650 Mg" });
    key(chip(), "Enter");
    key(chip(), "Delete");
    expect(log).toHaveBeenCalledWith("suggestion_accepted", { med_key: usualKey({ name: "Dolo", strength: "650 mg" }), context: "favourite" });
    expect(log).toHaveBeenCalledWith("suggestion_rejected", { med_key: usualKey({ name: "Dolo", strength: "650 mg" }), context: "favourite" });
    expect(usualKey({ name: "Dolo", strength: "650 mg" })).toBe(usualKey({ name: "dolo", strength: "650 MG" }));
  });

  it("offers no undo for an add the form cannot take back, and does for one it can", () => {
    const { unmount } = render(<QuickAddPanel api={api} medicines={[]} form={form} onAddFavorite={vi.fn()} onApplySet={vi.fn()} />);
    key(screen.getByRole("button", { name: "Add Dolo 650" }), "Enter");
    expect(screen.getByRole("status")).not.toHaveTextContent(/undo/i);
    unmount();
    const onUndoFavorite = vi.fn();
    render(<QuickAddPanel api={api} medicines={[]} form={form} onAddFavorite={vi.fn()} onApplySet={vi.fn()} onUndoFavorite={onUndoFavorite} />);
    key(screen.getByRole("button", { name: "Add Dolo 650" }), "Enter");
    key(screen.getByRole("button", { name: "Add Dolo 650" }), "z", { ctrlKey: true });
    expect(onUndoFavorite).toHaveBeenCalledWith(fav);
  });
});
