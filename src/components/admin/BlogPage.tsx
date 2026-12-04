import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { FileText, Plus, Search, Pencil, Trash2, Eye, EyeOff, Sparkles, Loader2, Image as ImageIcon, Upload, X, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { format } from "date-fns";
const RichTextEditor = lazy(() => import("./RichTextEditor"));
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import { markdownToHtml } from "@/lib/markdown";
import { nextPublishedAt } from "@/lib/blogPublish";
import { blogStats, blogGuidanceText } from "@/lib/blogStats";
import { requestBlogBanner, type BannerResult } from "@/lib/blogBanner";
import LockedFeatureCard from "./LockedFeatureCard";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { compressImage } from "@/lib/imageCompress";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";

type BlogPost = {
  id: string;
  title: string;
  excerpt: string | null;
  // Not part of the list query (can be large HTML); loaded when a post is opened for editing.
  content?: string | null;
  category: string | null;
  featured_image_url: string | null;
  is_published: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  practitioner_id?: string | null;
  ai_assisted?: boolean;
};

const PAGE_SIZE = 24;
// Everything the cards need, deliberately without `content`.
const POST_LIST_COLUMNS =
  "id, title, excerpt, category, featured_image_url, is_published, published_at, created_at, updated_at, practitioner_id, ai_assisted";
const sanitizeSearchTerm = (term: string) => term.replace(/[,()%_*\\]/g, " ").trim();

const categories = [
  "General Health", "Heart Health", "Diabetes", "Skin Care", "Mental Health",
  "Nutrition", "Fitness", "Women's Health", "Children's Health", "Prevention",
];

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
const MAX_IMAGE_MB = 5;

const BlogPage = () => {
  const { profile, can, myPractitionerId } = useProfile();
  const { isMulti, active: activeDoctors, practitioners: allDoctors } = usePractitioners();
  const { hasFeature, sourceOf, loading: featuresLoading } = useFeatureAccess();
  const isPremium = hasFeature(FEATURE_KEYS.AI_BLOG_WRITER);
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const postsRef = useRef<BlogPost[]>([]);
  postsRef.current = posts;
  const [matchCount, setMatchCount] = useState(0);
  const [counts, setCounts] = useState({ total: 0, published: 0 });
  const [loadingMore, setLoadingMore] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [editing, setEditing] = useState<BlogPost | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiTopic, setAiTopic] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const [bannerGenerating, setBannerGenerating] = useState(false);
  const [deleting, setDeleting] = useState<BlogPost | null>(null);
  const [form, setForm] = useState({
    title: "", excerpt: "", content: "", category: "",
    featured_image_url: "" as string | null,
    ai_assisted: false,
    // Author: a practitioner id, or "" for the clinic. Only used by multi-doctor clinics.
    practitioner_id: "",
  });

  // Form as it was when the editor opened; the editor is dirty only while open and different from it.
  const [formBaseline, setFormBaseline] = useState<string | null>(null);
  const editorDirty = showEditor && formBaseline !== null && JSON.stringify(form) !== formBaseline;
  const { guard, pendingLeave, confirmLeave, cancelLeave } = useUnsavedChangesGuard(editorDirty);
  const closeEditor = () => guard(() => setShowEditor(false));

  // A slower, older response must never overwrite a newer one.
  const loadSeq = useRef(0);
  // "reset": first page (search changed); "refresh": reload what is already shown (after a
  // save/delete); "more": append the next page.
  const load = async (mode: "reset" | "refresh" | "more" = "refresh") => {
    if (!profile) return;
    const seq = ++loadSeq.current;
    const loaded = postsRef.current.length;
    const from = mode === "more" ? loaded : 0;
    const to = mode === "more" ? loaded + PAGE_SIZE - 1 : Math.max(PAGE_SIZE, mode === "refresh" ? loaded : 0) - 1;
    let q = supabase
      .from("blog_posts")
      .select(POST_LIST_COLUMNS, { count: "exact" })
      .eq("doctor_id", profile.id);
    const term = sanitizeSearchTerm(debouncedSearch);
    if (term) q = q.or(`title.ilike.%${term}%,category.ilike.%${term}%`);
    q = q.order("created_at", { ascending: false }).order("id").range(from, to);
    if (mode === "more") setLoadingMore(true);
    const [{ data, count, error }, totalRes, publishedRes] = await Promise.all([
      q,
      mode === "more" ? null : supabase.from("blog_posts").select("id", { count: "exact", head: true }).eq("doctor_id", profile.id),
      mode === "more" ? null : supabase.from("blog_posts").select("id", { count: "exact", head: true }).eq("doctor_id", profile.id).eq("is_published", true),
    ]);
    if (mode === "more") setLoadingMore(false);
    if (seq !== loadSeq.current) return;
    if (error) {
      toast({ title: "Could not load posts", description: error.message, variant: "destructive" });
      return;
    }
    const rows = (data || []) as BlogPost[];
    setPosts((prev) => {
      if (mode !== "more") return rows;
      const seen = new Set(prev.map((p) => p.id));
      return [...prev, ...rows.filter((r) => !seen.has(r.id))];
    });
    setMatchCount(count ?? rows.length);
    if (totalRes && publishedRes) setCounts({ total: totalRes.count ?? 0, published: publishedRes.count ?? 0 });
  };

  useEffect(() => { load("reset"); }, [profile?.id, debouncedSearch]);

  const openNew = () => {
    setEditing(null);
    const mine = myPractitionerId && activeDoctors.some((d) => d.id === myPractitionerId) ? myPractitionerId : "";
    const fresh = { title: "", excerpt: "", content: "", category: "", featured_image_url: "", ai_assisted: false, practitioner_id: isMulti ? mine : "" };
    setForm(fresh);
    setFormBaseline(JSON.stringify(fresh));
    setShowEditor(true);
  };

  const openEdit = async (post: BlogPost) => {
    if (openingId) return;
    // The list carries no article body: fetch it now.
    setOpeningId(post.id);
    const { data, error } = await supabase.from("blog_posts").select("content").eq("id", post.id).maybeSingle();
    setOpeningId(null);
    if (error || !data) {
      toast({ title: "Could not open post", description: error?.message ?? "Post not found", variant: "destructive" });
      return;
    }
    setEditing({ ...post, content: data.content });
    const loaded = {
      title: post.title,
      excerpt: post.excerpt || "",
      content: data.content || "",
      category: post.category || "",
      featured_image_url: post.featured_image_url || "",
      ai_assisted: Boolean(post.ai_assisted),
      practitioner_id: post.practitioner_id ?? "",
    };
    setForm(loaded);
    setFormBaseline(JSON.stringify(loaded));
    setShowEditor(true);
  };

  const uploadFeaturedImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file || !profile) return;

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      toast({ title: "Unsupported file type", description: "Please upload a JPG, PNG, or WebP image.", variant: "destructive" });
      return;
    }
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      toast({ title: "Image too large", description: `Please upload an image under ${MAX_IMAGE_MB}MB.`, variant: "destructive" });
      return;
    }

    setImageUploading(true);
    const toUpload = await compressImage(file, { maxEdge: 1600, quality: 0.82 });
    const ext = toUpload.name.split(".").pop();
    const path = `${profile.id}/blog/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("doctor-uploads").upload(path, toUpload);
    setImageUploading(false);
    if (error) {
      toast({ title: "Upload failed", description: error.message, variant: "destructive" });
      return;
    }
    const { data: { publicUrl } } = supabase.storage.from("doctor-uploads").getPublicUrl(path);
    setForm((f) => ({ ...f, featured_image_url: publicUrl }));
    toast({ title: "Image uploaded" });
  };

  const removeFeaturedImage = () => setForm((f) => ({ ...f, featured_image_url: "" }));

  // AI cover image for this article. `quiet` is the automatic run after an AI draft: it never shows an error
  // toast for "not available", the doctor simply keeps the default cover and can upload one.
  const generateBanner = async (input: { title: string; category?: string; excerpt?: string }, quiet = false) => {
    if (bannerGenerating) return;
    setBannerGenerating(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const result = await requestBlogBanner(input, sessionData.session?.access_token);
      if (result.ok) {
        setForm((f) => ({ ...f, featured_image_url: result.url }));
        toast({ title: "Banner created", description: "Check it, then publish. You can regenerate or upload your own." });
      } else {
        const failure = result as Extract<BannerResult, { ok: false }>;
        if (quiet && failure.reason === "unavailable") {
          toast({ title: "No banner was created", description: "You can upload a cover image. A default cover is used until then." });
        } else {
          toast({ title: "Could not create a banner", description: failure.message, variant: "destructive" });
        }
      }
    } finally {
      setBannerGenerating(false);
    }
  };

  const save = async (publish: boolean) => {
    if (!profile || !form.title.trim()) {
      toast({ title: "Title is required", variant: "destructive" });
      return;
    }

    const payload = {
      title: form.title,
      excerpt: form.excerpt || null,
      content: form.content || null,
      category: form.category || null,
      featured_image_url: form.featured_image_url || null,
      is_published: publish,
      published_at: nextPublishedAt(editing, publish),
      // Set when the AI Blog Writer drafted the post; the article then discloses it.
      ai_assisted: form.ai_assisted,
      // Multi-doctor clinics only; a single-doctor payload never carries the key.
      ...(isMulti ? { practitioner_id: form.practitioner_id || null } : {}),
    };

    const { error } = editing
      ? await supabase.from("blog_posts").update(payload as any).eq("id", editing.id)
      : await supabase.from("blog_posts").insert({ ...payload, doctor_id: profile.id } as any);
    if (error) {
      toast({ title: "Could not save post", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: publish ? (editing?.is_published ? "Post updated" : "Post published") : "Saved as draft" });
    setShowEditor(false);
    load();
  };

  const deletePost = async (id: string): Promise<boolean> => {
    const { error } = await supabase.from("blog_posts").delete().eq("id", id);
    if (error) {
      toast({ title: "Could not delete post", description: error.message, variant: "destructive" });
      return false;
    }
    toast({ title: "Post deleted" });
    load();
    return true;
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const ok = await deletePost(deleting.id);
    if (ok) setDeleting(null);
  };

  const togglePublish = async (post: BlogPost) => {
    const newStatus = !post.is_published;
    const { error } = await supabase.from("blog_posts").update({
      is_published: newStatus,
      published_at: nextPublishedAt(post, newStatus),
    }).eq("id", post.id);
    if (error) {
      toast({ title: newStatus ? "Could not publish" : "Could not unpublish", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: newStatus ? "Published" : "Unpublished" });
    load();
  };

  // Author options: active doctors, plus the post's current author if they were deactivated since.
  const authorOptions = (() => {
    const list = [...activeDoctors];
    const cur = form.practitioner_id;
    if (cur && !list.some((d) => d.id === cur)) {
      const gone = allDoctors.find((d) => d.id === cur);
      if (gone) list.push(gone);
    }
    return list;
  })();
  const selectedAuthor = isMulti ? authorOptions.find((d) => d.id === form.practitioner_id) : undefined;
  const author = selectedAuthor
    ? { name: selectedAuthor.display_name, specialization: selectedAuthor.specialization }
    : { name: profile?.full_name, specialization: profile?.specialization };

  const generateWithAI = async () => {
    if (!aiTopic.trim()) return;
    setAiLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45_000);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-blog-writer`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session?.access_token}`,
        },
        body: JSON.stringify({ topic: aiTopic, doctorName: author.name, specialization: author.specialization }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const message = errData.error || errData.message || errData.details || "Try again later.";
        if (res.status === 429) {
          toast({ title: "Rate limit exceeded", description: message, variant: "destructive" });
        } else if (res.status === 402) {
          toast({ title: "AI credits exhausted", description: message, variant: "destructive" });
        } else if (res.status === 403) {
          toast({ title: "Premium feature", description: message, variant: "destructive" });
        } else if (res.status === 502 || res.status === 504) {
          toast({ title: "AI generation unavailable", description: message, variant: "destructive" });
        } else {
          toast({ title: "AI generation failed", description: message, variant: "destructive" });
        }
        return;
      }

      const data = await res.json();
      if (!data.content) {
        toast({ title: "AI generation failed", description: "No content was returned. Please try again.", variant: "destructive" });
        return;
      }
      setForm({
        ...form,
        title: data.title || aiTopic,
        excerpt: data.excerpt || "",
        content: markdownToHtml(data.content),
        category: data.category || form.category,
        ai_assisted: true,
      });
      setAiTopic("");
      toast({ title: "AI draft generated! Review and publish." });
      if (!form.featured_image_url) void generateBanner({ title: data.title || aiTopic, category: data.category || form.category, excerpt: data.excerpt || "" }, true);
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === "AbortError";
      toast({
        title: "AI generation failed",
        description: isTimeout ? "The request timed out. Please try again." : "Please check your connection and try again.",
        variant: "destructive",
      });
    } finally {
      clearTimeout(timeoutId);
      setAiLoading(false);
    }
  };

  const stats = blogStats(form.content);

  // Search runs in the database, so the loaded rows are already the matching ones.
  const filtered = posts;

  const publishedCount = counts.published;
  const draftCount = Math.max(0, counts.total - counts.published);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
            <FileText className="h-6 w-6 text-ai-purple" /> Blog Management
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {publishedCount} published · {draftCount} drafts
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Published posts also appear on Doctylia's Health Articles page unless you hide your profile from the directory in Profile settings.
          </p>
        </div>
        {can("blog.create") && (
        <Button onClick={openNew} className="bg-royal hover:bg-royal/90">
          <Plus className="h-4 w-4 mr-1" /> New Post
        </Button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input className="pl-9" placeholder="Search posts..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {/* Posts Grid */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.length === 0 ? (
          <div className="col-span-full text-center py-16">
            <FileText className="h-12 w-12 text-muted-foreground/30 mx-auto mb-3" />
            <p className="text-muted-foreground">No blog posts yet. Write your first article!</p>
            {can("blog.create") && (
            <Button onClick={openNew} variant="outline" className="mt-4">
              <Plus className="h-4 w-4 mr-1" /> Create Post
            </Button>
            )}
          </div>
        ) : filtered.map((post) => (
          <div key={post.id} className="bg-card rounded-xl border border-border overflow-hidden hover:shadow-md transition-shadow">
            {post.featured_image_url ? (
              <img src={post.featured_image_url} alt={post.title} className="w-full h-32 object-cover" loading="lazy" decoding="async" />
            ) : (
              <div className="w-full h-32 bg-secondary flex items-center justify-center">
                <ImageIcon className="h-6 w-6 text-muted-foreground/40" />
              </div>
            )}
            <div className="p-5 space-y-3">
              <div className="flex items-start justify-between">
                <span className={`text-xs px-2 py-0.5 rounded-pill font-medium ${
                  post.is_published ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
                }`}>
                  {post.is_published ? "Published" : "Draft"}
                </span>
                {post.category && (
                  <span className="text-xs px-2 py-0.5 rounded-pill bg-ai-purple/10 text-ai-purple font-medium">
                    {post.category}
                  </span>
                )}
              </div>
              <h3 className="font-heading font-semibold text-primary line-clamp-2">{post.title}</h3>
              {post.excerpt && (
                <p className="text-sm text-muted-foreground line-clamp-2">{post.excerpt}</p>
              )}
              <p className="text-xs text-muted-foreground">
                {format(new Date(post.created_at), "MMM d, yyyy")}
              </p>
              <div className="flex gap-1 pt-2 border-t border-border">
                {can("blog.edit") && (
                  <Button size="sm" variant="ghost" className="text-xs h-8" disabled={openingId === post.id} onClick={() => openEdit(post)}>
                    <Pencil className="h-3 w-3 mr-1" /> Edit
                  </Button>
                )}
                {can("blog.edit") && (
                  <Button size="sm" variant="ghost" className="text-xs h-8" onClick={() => togglePublish(post)}>
                    {post.is_published ? <><EyeOff className="h-3 w-3 mr-1" /> Unpublish</> : <><Eye className="h-3 w-3 mr-1" /> Publish</>}
                  </Button>
                )}
                {can("blog.delete") && (
                  <Button size="sm" variant="ghost" className="text-xs h-8 text-destructive" onClick={() => setDeleting(post)}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {posts.length < matchCount && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => load("more")} disabled={loadingMore}>
            {loadingMore ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
            Load more ({posts.length} of {matchCount})
          </Button>
        </div>
      )}

      {/* Editor Dialog */}
      <Dialog open={showEditor} onOpenChange={(o) => { if (o) setShowEditor(true); else closeEditor(); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Post" : "New Blog Post"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-5">
            {isMulti && (
              <div className="space-y-1.5">
                <Label htmlFor="blog-author">Author</Label>
                <Select value={form.practitioner_id || "clinic"} onValueChange={(v) => setForm({ ...form, practitioner_id: v === "clinic" ? "" : v })}>
                  <SelectTrigger id="blog-author" aria-label="Author" className="h-10 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="clinic">Clinic</SelectItem>
                    {authorOptions.map((d) => <SelectItem key={d.id} value={d.id}>{d.display_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* AI Writer */}
            {isPremium ? (
              <div className="p-4 rounded-xl bg-ai-purple/5 border border-ai-purple/20 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-ai-purple">
                  <Sparkles className="h-4 w-4" /> AI Blog Writer
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Enter topic e.g. 'Top 10 tips for heart health'"
                    value={aiTopic}
                    onChange={(e) => setAiTopic(e.target.value)}
                    className="flex-1"
                  />
                  <Button
                    onClick={generateWithAI}
                    disabled={aiLoading || !aiTopic.trim()}
                    className="bg-ai-purple hover:bg-ai-purple/90 text-white"
                  >
                    {aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4 mr-1" />}
                    {aiLoading ? "Writing..." : "Generate"}
                  </Button>
                </div>
              </div>
            ) : featuresLoading ? (
              <div className="p-4 rounded-xl bg-secondary/50 text-sm text-muted-foreground">Checking your plan…</div>
            ) : (
              <LockedFeatureCard
                featureName="AI Blog Writer"
                description="Generate patient-friendly health articles with AI in seconds. Available on Pro and Premium."
                source={sourceOf(FEATURE_KEYS.AI_BLOG_WRITER)}
              />
            )}

            <div className="space-y-1.5">
              <Label>Title *</Label>
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Your article title" className="h-10" />
            </div>

            <div className="space-y-1.5">
              <Label>Featured Image</Label>
              {form.featured_image_url ? (
                <div className="relative w-full max-w-xs rounded-xl overflow-hidden border border-border group">
                  <img src={form.featured_image_url} alt={form.title ? `Featured image for ${form.title}` : "Featured image for this article"} className="w-full aspect-video object-cover" />
                  {bannerGenerating && (
                    <div role="status" className="absolute inset-0 bg-background/70 flex flex-col items-center justify-center gap-2 text-xs font-medium text-foreground">
                      <Loader2 className="h-5 w-5 animate-spin" /> Creating a new banner…
                    </div>
                  )}
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center justify-center gap-2">
                    <label className="cursor-pointer">
                      <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" className="hidden" onChange={uploadFeaturedImage} disabled={imageUploading} />
                      <span className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-pill bg-white text-foreground font-medium hover:bg-white/90">
                        <Upload className="h-3 w-3" /> Replace
                      </span>
                    </label>
                    <button type="button" onClick={removeFeaturedImage} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-pill bg-destructive text-destructive-foreground font-medium hover:bg-destructive/90">
                      <X className="h-3 w-3" /> Remove
                    </button>
                  </div>
                </div>
              ) : bannerGenerating ? (
                <div role="status" className="flex flex-col items-center justify-center gap-2 w-full max-w-xs aspect-video rounded-xl border-2 border-dashed border-royal/40 text-royal">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span className="text-xs font-medium">Creating your banner with AI…</span>
                </div>
              ) : (
                <label className={`flex flex-col items-center justify-center gap-2 w-full max-w-xs aspect-video rounded-xl border-2 border-dashed border-border text-muted-foreground hover:border-royal/50 hover:text-royal transition-colors ${imageUploading ? "pointer-events-none opacity-60" : "cursor-pointer"}`}>
                  <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" className="hidden" onChange={uploadFeaturedImage} disabled={imageUploading} />
                  {imageUploading ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImageIcon className="h-6 w-6" />}
                  <span className="text-xs font-medium">{imageUploading ? "Uploading..." : "No banner yet. Click to upload a cover image"}</span>
                </label>
              )}
              {isPremium && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 text-xs"
                  disabled={bannerGenerating || imageUploading || !form.title.trim()}
                  onClick={() => generateBanner({ title: form.title, category: form.category, excerpt: form.excerpt })}
                >
                  {bannerGenerating ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1.5" />}
                  {form.featured_image_url ? "Make a new banner with AI" : "Create banner with AI"}
                </Button>
              )}
              <p className="text-[11px] text-muted-foreground">JPG, PNG or WebP · up to {MAX_IMAGE_MB}MB · shown on your Health Articles section. {isPremium ? "A banner is created automatically after an AI draft; you can also generate one from your title or upload your own. " : ""}Without one, a default cover is shown.</p>
            </div>

            <div className="space-y-1.5">
              <Label>Excerpt</Label>
              <Input value={form.excerpt} onChange={(e) => setForm({ ...form, excerpt: e.target.value })} placeholder="Brief summary (1-2 sentences)" className="h-10" />
            </div>
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger className="h-10"><SelectValue placeholder="Select category" /></SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Content</Label>
              <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                <RichTextEditor
                  value={form.content}
                  onChange={(html) => setForm({ ...form, content: html })}
                  placeholder="Write your article content here..."
                  hideStats
                />
              </Suspense>
              <p data-testid="blog-stats" aria-live="polite" className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{stats.words} words</span> · {stats.characters} characters
                {stats.words > 0 && ` · ${stats.readingMinutes} min read`} · {blogGuidanceText(stats.guidance)}
              </p>
            </div>
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                {editing?.is_published ? "This post is live." : "Nothing goes live until you press Publish."}
              </p>
              <div className="flex items-center gap-2">
                {editorDirty && <span role="status" className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">Unsaved changes</span>}
                <Button variant="outline" onClick={closeEditor}>Cancel</Button>
                {editing?.is_published ? (
                  <>
                    <Button variant="outline" onClick={() => save(false)}>Move to drafts</Button>
                    <Button onClick={() => save(true)} className="bg-royal hover:bg-royal/90">Save changes</Button>
                  </>
                ) : (
                  <>
                    <Button variant="outline" onClick={() => save(false)}>Save draft</Button>
                    <Button onClick={() => save(true)} className="bg-royal hover:bg-royal/90">Publish</Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingLeave} onOpenChange={(o) => !o && cancelLeave()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
            <AlertDialogDescription>This post has unsaved changes. If you close the editor now they will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={confirmLeave}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this post?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <strong>{deleting?.title}</strong> and cannot be undone.
              {deleting?.is_published && " It will also come down from your public blog immediately."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default BlogPage;
