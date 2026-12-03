import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { useBarcodeScanner } from "./useBarcodeScanner";

const Host = ({ onScan, enabled = true }: { onScan: (c: string) => void; enabled?: boolean }) => {
  useBarcodeScanner({ enabled, onScan });
  return (
    <div>
      <input aria-label="other" />
      <input aria-label="scan" data-scan-target />
    </div>
  );
};

const burst = (el: Element | Document, text: string, gap = 5) => {
  for (const ch of text) {
    fireEvent.keyDown(el, { key: ch });
    act(() => void vi.advanceTimersByTime(gap));
  }
};

describe("useBarcodeScanner", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reports a fast burst ended by Enter, and cancels the Enter", () => {
    const onScan = vi.fn();
    render(<Host onScan={onScan} />);
    burst(document.body, "8901234567890");
    const enter = fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onScan).toHaveBeenCalledWith("8901234567890");
    expect(enter).toBe(false); // preventDefault called
  });

  it("reports an Enter-less burst after the idle pause", () => {
    const onScan = vi.fn();
    render(<Host onScan={onScan} />);
    burst(document.body, "ABC12345");
    expect(onScan).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(120));
    expect(onScan).toHaveBeenCalledWith("ABC12345");
  });

  it("ignores slow human typing", () => {
    const onScan = vi.fn();
    render(<Host onScan={onScan} />);
    burst(document.body, "1234567890", 200);
    fireEvent.keyDown(document.body, { key: "Enter" });
    act(() => void vi.advanceTimersByTime(500));
    expect(onScan).not.toHaveBeenCalled();
  });

  it("ignores short bursts and modifier combos", () => {
    const onScan = vi.fn();
    render(<Host onScan={onScan} />);
    burst(document.body, "123");
    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.keyDown(document.body, { key: "c", ctrlKey: true });
    act(() => void vi.advanceTimersByTime(500));
    expect(onScan).not.toHaveBeenCalled();
  });

  it("does not hijack ordinary inputs", () => {
    const onScan = vi.fn();
    const { getByLabelText } = render(<Host onScan={onScan} />);
    const input = getByLabelText("other");
    input.focus();
    burst(input, "8901234567890");
    fireEvent.keyDown(input, { key: "Enter" });
    act(() => void vi.advanceTimersByTime(500));
    expect(onScan).not.toHaveBeenCalled();
  });

  it("captures a scan inside a data-scan-target field", () => {
    const onScan = vi.fn();
    const { getByLabelText } = render(<Host onScan={onScan} />);
    const input = getByLabelText("scan");
    input.focus();
    burst(input, "8901234567890");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onScan).toHaveBeenCalledWith("8901234567890");
  });

  it("keeps GS1 separators sent as Ctrl+]", () => {
    const onScan = vi.fn();
    render(<Host onScan={onScan} />);
    burst(document.body, "0108901234567890");
    fireEvent.keyDown(document.body, { key: "]", ctrlKey: true });
    burst(document.body, "10L1");
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onScan).toHaveBeenCalledWith("0108901234567890\x1d10L1");
  });

  it("does nothing when disabled", () => {
    const onScan = vi.fn();
    render(<Host onScan={onScan} enabled={false} />);
    burst(document.body, "8901234567890");
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onScan).not.toHaveBeenCalled();
  });
});
