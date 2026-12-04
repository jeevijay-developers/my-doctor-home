// Settings keys each editor section reads (used with useSettingsSlice).

export const HERO_KEYS = [
  "hero_photo_url", "hero_headline_line1", "hero_headline_line2", "hero_description", "hero_location_label",
  "hero_hours_label", "hero_primary_button_label", "hero_secondary_button_label", "hero_directions_label",
  "show_hero_stat_badge", "hero_stat_text", "hero_stat_icon",
] as const;

export const QUICK_STATS_KEYS = ["show_quick_stats", "quick_stats"] as const;

export const ABOUT_KEYS = ["show_about", "about_photo_url"] as const;

export const BOOKING_KEYS = ["booking_advance_days", "require_payment", "auto_confirm", "buffer_minutes"] as const;

export const WEBSITE_SETTINGS_KEYS = [
  "seo_title", "seo_description", "whatsapp_number", "whatsapp_message",
  "social_facebook", "social_instagram", "social_youtube", "social_linkedin", "google_analytics_id",
] as const;
