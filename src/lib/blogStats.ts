const WORDS_PER_MINUTE = 200;
export const BLOG_RECOMMENDED_MIN_WORDS = 600;
export const BLOG_LONG_WORDS = 2500;

const ENTITIES: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

/** Plain text of rich-text HTML: tags dropped (block ends become spaces), common entities decoded. */
export function htmlToPlainText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>|<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

export type BlogStats = {
  words: number;
  characters: number;
  readingMinutes: number;
  guidance: "empty" | "short" | "good" | "long";
};

export function blogStats(html: string | null | undefined): BlogStats {
  const text = htmlToPlainText(html);
  const words = text ? text.split(" ").length : 0;
  const guidance = words === 0 ? "empty"
    : words < BLOG_RECOMMENDED_MIN_WORDS ? "short"
    : words > BLOG_LONG_WORDS ? "long" : "good";
  return { words, characters: text.length, readingMinutes: words ? Math.max(1, Math.round(words / WORDS_PER_MINUTE)) : 0, guidance };
}

export function blogGuidanceText(g: BlogStats["guidance"]): string {
  switch (g) {
    case "empty": return `Articles of ${BLOG_RECOMMENDED_MIN_WORDS}+ words tend to rank better on Google.`;
    case "short": return `Short for search: aim for ${BLOG_RECOMMENDED_MIN_WORDS}+ words (you can still save).`;
    case "long": return "Long article: consider splitting it or adding headings.";
    default: return "Good length for search.";
  }
}
