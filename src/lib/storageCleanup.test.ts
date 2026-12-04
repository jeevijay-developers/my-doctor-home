import { describe, expect, it, vi } from "vitest";
import { removeReplacedUpload, uploadPathFromUrl } from "./storageCleanup";

const base = "https://x.supabase.co/storage/v1/object/public/doctor-uploads/";

function client(error: { message: string } | null = null) {
  const remove = vi.fn().mockResolvedValue({ error });
  return { remove, supabase: { storage: { from: vi.fn(() => ({ remove })) } } };
}

describe("uploadPathFromUrl", () => {
  it("strips the query string", () => {
    expect(uploadPathFromUrl(`${base}abc/photo.jpg?v=1`)).toBe("abc/photo.jpg");
  });
  it("rejects other buckets and empty values", () => {
    expect(uploadPathFromUrl("https://x/object/public/other/abc/p.jpg")).toBeNull();
    expect(uploadPathFromUrl(null)).toBeNull();
  });
});

describe("removeReplacedUpload", () => {
  it("removes the old file when the path changed", async () => {
    const { supabase, remove } = client();
    const ok = await removeReplacedUpload(supabase, `${base}abc/hero-photo.jpg?v=1`, "abc/hero-photo.webp", "abc/hero-photo.");
    expect(ok).toBe(true);
    expect(remove).toHaveBeenCalledWith(["abc/hero-photo.jpg"]);
  });
  it("keeps the file when the path is the same", async () => {
    const { supabase, remove } = client();
    expect(await removeReplacedUpload(supabase, `${base}abc/hero-photo.jpg?v=1`, "abc/hero-photo.jpg", "abc/")).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });
  it("never deletes outside the owner prefix", async () => {
    const { supabase, remove } = client();
    expect(await removeReplacedUpload(supabase, `${base}other/hero-photo.jpg`, "abc/hero-photo.webp", "abc/")).toBe(false);
    expect(await removeReplacedUpload(supabase, `${base}abc/../other/x.jpg`, "abc/y.webp", "abc/")).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });
  it("ignores foreign URLs and missing values", async () => {
    const { supabase, remove } = client();
    expect(await removeReplacedUpload(supabase, "https://example.com/a.jpg", "abc/a.webp", "abc/")).toBe(false);
    expect(await removeReplacedUpload(supabase, null, "abc/a.webp", "abc/")).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  });
  it("swallows storage errors and exceptions", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = client({ message: "nope" });
    expect(await removeReplacedUpload(failing.supabase, `${base}abc/p.jpg`, "abc/p.webp", "abc/")).toBe(false);
    const throwing = { storage: { from: () => { throw new Error("boom"); } } };
    expect(await removeReplacedUpload(throwing as never, `${base}abc/p.jpg`, "abc/p.webp", "abc/")).toBe(false);
    warn.mockRestore();
  });
});
