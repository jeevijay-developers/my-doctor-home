export const GALLERY_MAX_PHOTOS = 6;
export const GALLERY_MAX_BYTES = 5 * 1024 * 1024;
export const GALLERY_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const GALLERY_ACCEPT = GALLERY_TYPES.join(",");

export function planGalleryUpload(files: File[], existing: number) {
  const accepted: File[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const f of files) {
    if (!GALLERY_TYPES.includes(f.type)) rejected.push({ name: f.name, reason: "use a JPG, PNG or WebP image" });
    else if (f.size > GALLERY_MAX_BYTES) rejected.push({ name: f.name, reason: "larger than 5 MB" });
    else if (existing + accepted.length >= GALLERY_MAX_PHOTOS) rejected.push({ name: f.name, reason: `gallery is limited to ${GALLERY_MAX_PHOTOS} photos` });
    else accepted.push(f);
  }
  return { accepted, rejected };
}
