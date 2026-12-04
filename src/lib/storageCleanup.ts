// Cleans up files left behind in the `doctor-uploads` bucket when an image is replaced by one with a
// different extension (the compressor picks jpg/webp/png, so `hero-photo.jpg` can become `hero-photo.webp`).

const BUCKET = "doctor-uploads";
const PUBLIC_MARKER = `/object/public/${BUCKET}/`;

type RemoveClient = {
  storage: { from: (bucket: string) => { remove: (paths: string[]) => PromiseLike<{ error: { message?: string } | null }> } };
};

/** Storage path inside doctor-uploads for one of its public URLs, or null for anything else. */
export function uploadPathFromUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const at = url.indexOf(PUBLIC_MARKER);
  if (at < 0) return null;
  const raw = url.slice(at + PUBLIC_MARKER.length).split(/[?#]/)[0];
  let path: string;
  try { path = decodeURIComponent(raw); } catch { return null; }
  return path || null;
}

/**
 * Removes the previously stored upload, but only when it is a different object than the new one and lives
 * under `ownerPrefix` (e.g. `${doctorId}/hero-photo.`). Never throws and never blocks a save.
 * Returns true when a delete was attempted successfully.
 */
export async function removeReplacedUpload(
  supabase: RemoveClient,
  previousUrl: string | null | undefined,
  newPath: string | null | undefined,
  ownerPrefix: string,
): Promise<boolean> {
  try {
    const previousPath = uploadPathFromUrl(previousUrl);
    if (!previousPath || !newPath || !ownerPrefix) return false;
    if (previousPath === newPath) return false;
    if (!previousPath.startsWith(ownerPrefix)) return false;
    if (previousPath.includes("..")) return false;
    const { error } = await supabase.storage.from(BUCKET).remove([previousPath]);
    if (error) { console.warn("Could not remove replaced upload", error.message); return false; }
    return true;
  } catch (err) {
    console.warn("Could not remove replaced upload", err);
    return false;
  }
}
