// Clinic logo upload rules. The doctor-uploads bucket only accepts png/jpeg/webp/gif (5 MB), so SVG is not
// offered even though it would suit logos: storage would refuse it, and an SVG in a public bucket can carry
// script. The 1 MB cap keeps the public page light.
export const LOGO_MAX_BYTES = 1024 * 1024;
const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const LOGO_ACCEPT = Object.keys(TYPES).join(",");

export const logoExtension = (file: Pick<File, "type">): string | null => TYPES[file.type] ?? null;

/** An error message for the owner, or null when the file can be uploaded. */
export function validateLogoFile(file: Pick<File, "type" | "size">): string | null {
  if (!logoExtension(file)) return "Use a PNG, JPG or WebP image.";
  if (file.size > LOGO_MAX_BYTES) return "The logo must be 1 MB or smaller.";
  return null;
}
