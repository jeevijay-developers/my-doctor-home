import { describe, expect, it } from "vitest";
import { compressImage, fitSize, renameForType } from "./imageCompress";

describe("fitSize", () => {
  it("never upscales", () => {
    expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
  it("fits the longest edge and keeps the ratio", () => {
    expect(fitSize(4000, 2000, 1600)).toEqual({ width: 1600, height: 800 });
    expect(fitSize(2000, 4000, 1000)).toEqual({ width: 500, height: 1000 });
  });
});

describe("renameForType", () => {
  it("swaps the extension to match the output", () => {
    expect(renameForType("me.final.JPG", "image/webp")).toBe("me.final.webp");
    expect(renameForType("sig.png", "image/png")).toBe("sig.png");
  });
});

describe("compressImage", () => {
  it("returns non-raster files untouched", async () => {
    const gif = new File(["x"], "a.gif", { type: "image/gif" });
    expect(await compressImage(gif, { maxEdge: 100 })).toBe(gif);
    const svg = new File(["<svg/>"], "a.svg", { type: "image/svg+xml" });
    expect(await compressImage(svg, { maxEdge: 100 })).toBe(svg);
  });
  it("returns the original when decoding fails", async () => {
    const bad = new File(["not an image"], "a.jpg", { type: "image/jpeg" });
    expect(await compressImage(bad, { maxEdge: 100 })).toBe(bad);
  });
});
