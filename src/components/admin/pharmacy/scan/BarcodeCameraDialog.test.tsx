import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ScanButton } from "./BarcodeCameraDialog";

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).BarcodeDetector;
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
});

describe("ScanButton / BarcodeCameraDialog", () => {
  it("shows the USB-scanner fallback when BarcodeDetector is missing", async () => {
    render(<ScanButton onScan={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /scan with camera/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/use a usb scanner or type the code/i);
  });

  it("shows the fallback when camera permission is denied", async () => {
    (window as unknown as Record<string, unknown>).BarcodeDetector = class { detect = vi.fn(); };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn().mockRejectedValue(new Error("denied")) }, configurable: true });
    render(<ScanButton onScan={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /scan with camera/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/usb scanner/i));
  });

  it("stops the camera stream when closed", async () => {
    const stop = vi.fn();
    (window as unknown as Record<string, unknown>).BarcodeDetector = class { detect = vi.fn().mockResolvedValue([]); };
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
      configurable: true,
    });
    HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    render(<ScanButton onScan={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /scan with camera/i }));
    await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText(/camera preview/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });
});
