import { memo, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Plus, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { GALLERY_ACCEPT, GALLERY_MAX_PHOTOS, planGalleryUpload } from "@/lib/galleryUpload";
import { compressImage } from "@/lib/imageCompress";

// Gallery sub-component with captions
const GalleryUploaderImpl = ({ doctorId, canEdit }: { doctorId?: string; canEdit: boolean }) => {
  const [photos, setPhotos] = useState<any[]>([]);
  const [editingCaption, setEditingCaption] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    if (!doctorId) return;
    supabase.from("gallery_photos").select("*").eq("doctor_id", doctorId).order("sort_order").then(({ data }) => setPhotos(data || []));
  }, [doctorId]);

  const uploadFiles = async (picked: File[]) => {
    if (!doctorId || !canEdit || picked.length === 0) return;
    const { accepted, rejected } = planGalleryUpload(picked, photos.length);
    setNotes(rejected.map((r) => `${r.name}: ${r.reason}`));
    if (accepted.length === 0) return;
    setUploading(accepted.map((f) => f.name));
    const failed: string[] = [];
    const stamp = Date.now();
    // Up to 3 uploads at a time; results are kept by index so the gallery order matches the pick order.
    const uploaded: ({ publicUrl: string } | null)[] = new Array(accepted.length).fill(null);
    let next = 0;
    const worker = async () => {
      while (next < accepted.length) {
        const i = next++;
        const original = accepted[i];
        const file = await compressImage(original, { maxEdge: 1600, quality: 0.82 });
        const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
        const path = `${doctorId}/gallery/${stamp}-${i}.${ext}`;
        const { error } = await supabase.storage.from("doctor-uploads").upload(path, file);
        if (error) failed.push(`${original.name}: upload failed`);
        else uploaded[i] = supabase.storage.from("doctor-uploads").getPublicUrl(path).data;
        setUploading((u) => u.filter((n) => n !== original.name));
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, accepted.length) }, worker));
    let order = photos.length;
    for (let i = 0; i < accepted.length; i++) {
      const up = uploaded[i];
      if (!up) continue;
      const { error: insertError } = await supabase.from("gallery_photos").insert({ doctor_id: doctorId, photo_url: up.publicUrl, sort_order: order });
      if (insertError) failed.push(`${accepted[i].name}: could not be saved`); else order += 1;
    }
    const { data } = await supabase.from("gallery_photos").select("*").eq("doctor_id", doctorId).order("sort_order");
    setPhotos(data || []);
    setNotes((n) => [...n, ...failed]);
    const done = accepted.length - failed.length;
    if (done > 0) toast({ title: done === 1 ? "Photo uploaded" : `${done} photos uploaded` });
    if (failed.length > 0) toast({ title: "Some photos were not uploaded", variant: "destructive" });
  };

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    await uploadFiles(files);
  };

  const remove = async (id: string) => {
    if (!canEdit) return;
    await supabase.from("gallery_photos").delete().eq("id", id);
    setPhotos(photos.filter((p) => p.id !== id));
  };

  const updateCaption = async (id: string, caption: string) => {
    if (!canEdit) return;
    await supabase.from("gallery_photos").update({ caption }).eq("id", id);
    setPhotos(photos.map((p) => p.id === id ? { ...p, caption } : p));
    setEditingCaption(null);
  };

  const busy = uploading.length > 0;

  return (
    <div className="space-y-2">
    <div className="grid grid-cols-3 gap-2">
      {photos.map((p) => (
        <div key={p.id} className="space-y-1">
          <div className="relative aspect-square rounded-lg overflow-hidden group border border-border/40">
            <img src={p.photo_url} alt={p.caption || ""} className="w-full h-full object-cover" />
            {canEdit && (
              <button type="button" onClick={() => remove(p.id)} aria-label={`Remove photo${p.caption ? `: ${p.caption}` : ""}`} className="absolute top-1 right-1 bg-destructive/80 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition"><Trash2 className="h-3 w-3" /></button>
            )}
          </div>
          {editingCaption === p.id ? (
            <Input
              autoFocus
              defaultValue={p.caption || ""}
              placeholder="Caption..."
              className="h-7 text-xs"
              onBlur={(e) => updateCaption(p.id, e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && updateCaption(p.id, (e.target as HTMLInputElement).value)}
            />
          ) : (
            <button
              onClick={() => canEdit && setEditingCaption(p.id)}
              className="text-xs text-muted-foreground hover:text-primary truncate w-full text-left"
              disabled={!canEdit}
            >
              {p.caption || (canEdit ? "Add caption..." : "")}
            </button>
          )}
        </div>
      ))}
      {canEdit && photos.length < GALLERY_MAX_PHOTOS && (
        <label
          className={`aspect-square rounded-lg border-2 border-dashed flex flex-col items-center justify-center gap-1 text-center px-1 cursor-pointer hover:border-royal transition ${dragOver ? "border-royal bg-royal/5" : "border-border"} ${busy ? "pointer-events-none opacity-60" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void uploadFiles(Array.from(e.dataTransfer.files)); }}
        >
          <input type="file" accept={GALLERY_ACCEPT} multiple className="hidden" aria-label="Upload gallery photos" disabled={busy} onChange={upload} />
          <Plus className="h-6 w-6 text-muted-foreground" />
          <span className="text-[10px] text-muted-foreground leading-tight">Add photos (select several or drop)</span>
        </label>
      )}
    </div>
    {busy && (
      <ul className="text-xs text-muted-foreground space-y-0.5" aria-live="polite">
        {uploading.map((n) => <li key={n}>Uploading {n}...</li>)}
      </ul>
    )}
    {notes.length > 0 && (
      <ul role="alert" className="text-xs text-destructive space-y-0.5">
        {notes.map((n, i) => <li key={i}>{n}</li>)}
      </ul>
    )}
    </div>
  );
};

const GalleryUploader = memo(GalleryUploaderImpl);
export default GalleryUploader;
