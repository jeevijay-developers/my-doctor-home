import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import RxSectionCard from "./RxSectionCard";
import RxPageHeader from "./RxPageHeader";
import RxVisitDetails from "./RxVisitDetails";
import RxMobileActionBar from "./RxMobileActionBar";
import RxSideRail from "./RxSideRail";
import { scrollToFirstError } from "./scrollToFirstError";
import { useSaveShortcut } from "@/hooks/useSaveShortcut";

describe("RxSectionCard", () => {
  it("renders title, hint and content with the card look", () => {
    const { container } = render(<RxSectionCard title="Vitals" hint="Optional" className="x"><p>body</p></RxSectionCard>);
    expect(screen.getByText("Vitals").className).toContain("font-heading");
    expect(screen.getByText("Optional").className).toContain("text-muted-foreground");
    expect(screen.getByText("body").parentElement!.className).toContain("space-y-4");
    expect((container.firstChild as HTMLElement).className).toContain("shadow-none");
    expect((container.firstChild as HTMLElement).className).toContain("x");
  });
});

describe("RxPageHeader", () => {
  it("has the h1, subtitle, and calls back; actions are lg-only", () => {
    const onBack = vi.fn(), onCancel = vi.fn(), onSave = vi.fn();
    render(<RxPageHeader subtitle="Aaryan" onBack={onBack} onCancel={onCancel} onSave={onSave} aria-describedby="why" />);
    expect(screen.getByRole("heading", { level: 1, name: "New prescription" })).toBeInTheDocument();
    expect(screen.getByText("Aaryan")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Back to prescriptions" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const save = screen.getByRole("button", { name: "Save Prescription" });
    expect(save).toHaveAttribute("aria-describedby", "why");
    fireEvent.click(save);
    expect([onBack, onCancel, onSave].every((f) => f.mock.calls.length === 1)).toBe(true);
    expect(save.parentElement!.className).toContain("hidden lg:flex");
  });
  it("disables Save and shows the saving label", () => {
    render(<RxPageHeader onBack={vi.fn()} onCancel={vi.fn()} onSave={vi.fn()} saving saveLabel="Save" />);
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
  });
  it("respects saveDisabled and a custom label", () => {
    render(<RxPageHeader onBack={vi.fn()} onCancel={vi.fn()} onSave={vi.fn()} saveDisabled saveLabel="Update" />);
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
  });
});

describe("RxVisitDetails", () => {
  it("drops absent slots and the grid has the responsive classes", () => {
    const { container } = render(<RxVisitDetails doctor={<span>Doc</span>} consult={<span>Mode</span>} />);
    expect(screen.getByText("Doc")).toBeInTheDocument();
    expect(screen.getByText("Mode")).toBeInTheDocument();
    expect(container.querySelector(".grid.gap-4.grid-cols-1.sm\\:grid-cols-2.lg\\:grid-cols-3")).not.toBeNull();
    expect(container.querySelectorAll(".grid > div")).toHaveLength(2);
  });
  it("renders nothing with no slots", () => {
    const { container } = render(<RxVisitDetails />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("RxMobileActionBar", () => {
  const base = { onCancel: vi.fn(), onSave: vi.fn() };
  it("is lg:hidden and fixed to the bottom", () => {
    const { container } = render(<RxMobileActionBar {...base} />);
    const cls = (container.firstChild as HTMLElement).className;
    expect(cls).toContain("lg:hidden");
    expect(cls).toContain("fixed inset-x-0 bottom-0");
    expect(cls).toContain("pb-[env(safe-area-inset-bottom)]");
  });
  it("shows no safety line when clean, a checking line, or the alert counts", () => {
    const { rerender } = render(<RxMobileActionBar {...base} />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<RxMobileActionBar {...base} safetyChecking />);
    expect(screen.getByText("Checking safety…")).toBeInTheDocument();
    rerender(<RxMobileActionBar {...base} safetyAlerts={3} reasonsNeeded={2} />);
    const chip = screen.getByText("Safety: 3 alerts, 2 reasons needed");
    expect(chip.className).toContain("text-destructive");
    rerender(<RxMobileActionBar {...base} safetyAlerts={2} reasonsNeeded={0} />);
    expect(screen.getByRole("status").className).not.toContain("text-destructive");
  });
  it("Save and Cancel work", () => {
    const onSave = vi.fn(), onCancel = vi.fn();
    render(<RxMobileActionBar onSave={onSave} onCancel={onCancel} saveDisabled />);
    expect(screen.getByRole("button", { name: "Save Prescription" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("RxSideRail", () => {
  it("uses contents below lg and a sticky column from lg", () => {
    render(<RxSideRail><p>x</p></RxSideRail>);
    const cls = screen.getByRole("complementary").className;
    expect(cls).toContain("contents");
    expect(cls).toContain("lg:sticky");
    expect(cls).toContain("lg:top-24");
    expect(cls).toContain("lg:max-h-[calc(100vh-7rem)]");
    expect(cls).toContain("lg:overflow-y-auto");
  });
});

describe("scrollToFirstError", () => {
  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); document.body.innerHTML = ""; });
  it("focuses and marks the first existing id", () => {
    document.body.innerHTML = '<input id="b"/><input id="c"/>';
    expect(scrollToFirstError(["a", "b", "c"])).toBe(true);
    const b = document.getElementById("b")!;
    expect(document.activeElement).toBe(b);
    expect(b).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById("c")).not.toHaveAttribute("aria-invalid");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
  });
  it("returns false when nothing exists", () => {
    expect(scrollToFirstError(["nope"])).toBe(false);
  });
});

describe("useSaveShortcut", () => {
  const press = (init: KeyboardEventInit = { key: "s", ctrlKey: true }) => {
    const e = new KeyboardEvent("keydown", { ...init, cancelable: true, bubbles: true });
    document.dispatchEvent(e);
    return e;
  };
  beforeEach(() => { document.body.innerHTML = ""; });
  it("calls the handler and prevents the browser save", () => {
    const h = vi.fn();
    renderHook(() => useSaveShortcut(h));
    expect(press().defaultPrevented).toBe(true);
    expect(h).toHaveBeenCalledTimes(1);
    press({ key: "S", metaKey: true });
    expect(h).toHaveBeenCalledTimes(2);
  });
  it("ignores plain s, disabled, open dialogs and marked textareas", () => {
    const h = vi.fn();
    const { rerender } = renderHook(({ d }) => useSaveShortcut(h, { disabled: d }), { initialProps: { d: false } });
    press({ key: "s" });
    expect(h).not.toHaveBeenCalled();
    document.body.innerHTML = '<div role="dialog"></div>';
    press();
    expect(h).not.toHaveBeenCalled();
    document.body.innerHTML = '<textarea data-no-save-shortcut></textarea>';
    (document.querySelector("textarea") as HTMLTextAreaElement).focus();
    press();
    expect(h).not.toHaveBeenCalled();
    document.body.innerHTML = "";
    rerender({ d: true });
    expect(press().defaultPrevented).toBe(false);
    expect(h).not.toHaveBeenCalled();
  });
});
