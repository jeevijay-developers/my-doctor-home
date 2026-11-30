import { describe, expect, it } from "vitest";
import { GALLERY_MAX_BYTES, planGalleryUpload } from "./galleryUpload";

const f = (name: string, type: string, size = 1000) => new File([new Uint8Array(size)], name, { type });

describe("planGalleryUpload", () => {
  it("accepts several valid images", () => {
    const r = planGalleryUpload([f("a.jpg", "image/jpeg"), f("b.png", "image/png")], 0);
    expect(r.accepted).toHaveLength(2);
    expect(r.rejected).toHaveLength(0);
  });
  it("rejects bad types and oversize files", () => {
    const r = planGalleryUpload([f("a.gif", "image/gif"), f("b.jpg", "image/jpeg", GALLERY_MAX_BYTES + 1)], 0);
    expect(r.accepted).toHaveLength(0);
    expect(r.rejected).toHaveLength(2);
  });
  it("stops at the cap", () => {
    const r = planGalleryUpload([f("a.jpg", "image/jpeg"), f("b.jpg", "image/jpeg"), f("c.jpg", "image/jpeg")], 4);
    expect(r.accepted.map((x) => x.name)).toEqual(["a.jpg", "b.jpg"]);
    expect(r.rejected.map((x) => x.name)).toEqual(["c.jpg"]);
  });
});
