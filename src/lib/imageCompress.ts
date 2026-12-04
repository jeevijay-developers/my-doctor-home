// Shrinks photos in the browser before upload. Never throws: on any failure the original file
// is returned, so an upload is never blocked by compression.
export interface CompressOptions {
  /** Longest edge in pixels. Images already smaller are never upscaled. */
  maxEdge: number;
  /** 0..1 encoder quality. */
  quality?: number;
  /** Preferred output. "auto" = WebP when the browser can encode it, else JPEG. "png" keeps transparency. */
  type?: "auto" | "image/webp" | "image/jpeg" | "image/png";
}

const RASTER = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

let webpSupport: boolean | null = null;
function canEncodeWebp(): boolean {
  if (webpSupport !== null) return webpSupport;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    webpSupport = c.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    webpSupport = false;
  }
  return webpSupport;
}

const EXT: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };

/** File name with the extension matching the output type. */
export function renameForType(name: string, type: string): string {
  const dot = name.lastIndexOf(".");
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  const base = (dot > slash + 1 ? name.slice(0, dot) : name) || "image";
  return `${base}.${EXT[type] ?? "jpg"}`;
}

/** Size after fitting the longest edge to maxEdge, never enlarging. */
export function fitSize(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(longest > 0) || longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close?.() };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

export async function compressImage(file: File, opts: CompressOptions): Promise<File> {
  try {
    if (!RASTER.has(file.type)) return file; // GIF, SVG, HEIC, non-images: leave alone
    const { maxEdge, quality = 0.82, type = "auto" } = opts;
    const outType = type === "auto" ? (canEncodeWebp() ? "image/webp" : "image/jpeg") : type;
    const { source, width, height, release } = await decode(file);
    try {
      if (!(width > 0) || !(height > 0)) return file;
      const size = fitSize(width, height, maxEdge);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      if (outType === "image/jpeg") {
        ctx.fillStyle = "#ffffff"; // JPEG has no alpha
        ctx.fillRect(0, 0, size.width, size.height);
      }
      ctx.drawImage(source, 0, 0, size.width, size.height);
      const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, outType, quality));
      if (!blob || blob.type !== outType) return file; // encoder unsupported or failed
      const resized = size.width !== width || size.height !== height;
      // Keep the original when re-encoding did not help (and nothing needed shrinking).
      if (!resized && blob.size >= file.size) return file;
      return new File([blob], renameForType(file.name, outType), { type: outType, lastModified: Date.now() });
    } finally {
      release();
    }
  } catch {
    return file;
  }
}
