-- Length of a post's body, kept up to date by Postgres, so the sitemap can leave out thin posts
-- (test posts, a few words) without downloading every post's full content.
-- Safe to re-run. Thin-post threshold: THIN_POST_MIN_CHARS in src/lib/seo/blogSeo.ts (500).
ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS content_length integer
  GENERATED ALWAYS AS (coalesce(length(content), 0)) STORED;
