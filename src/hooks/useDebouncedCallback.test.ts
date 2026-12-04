import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useDebouncedCallback } from "./useDebouncedCallback";

describe("useDebouncedCallback", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs once after a burst", () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useDebouncedCallback(fn, 1000));
    result.current(); result.current();
    vi.advanceTimersByTime(500);
    result.current();
    vi.advanceTimersByTime(999);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("uses the latest callback", () => {
    const a = vi.fn(); const b = vi.fn();
    const { result, rerender } = renderHook(({ f }) => useDebouncedCallback(f, 100), { initialProps: { f: a } });
    result.current();
    rerender({ f: b });
    vi.advanceTimersByTime(100);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("cancels on unmount and via cancel()", () => {
    const fn = vi.fn();
    const { result, unmount } = renderHook(() => useDebouncedCallback(fn, 100));
    result.current(); result.current.cancel();
    vi.advanceTimersByTime(200);
    expect(fn).not.toHaveBeenCalled();
    result.current();
    unmount();
    vi.advanceTimersByTime(200);
    expect(fn).not.toHaveBeenCalled();
  });

  it("skips when shouldSkip returns true", () => {
    const fn = vi.fn();
    let skip = true;
    const { result } = renderHook(() => useDebouncedCallback(fn, 100, () => skip));
    result.current();
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
    skip = false;
    result.current();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
