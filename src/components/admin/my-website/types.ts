import type { ReviewSummaryRow } from "@/lib/reviewSummary";

// `offeredBy` (multi-doctor clinics only): the doctors this service is limited to; [] = every doctor,
// undefined = not loaded (never written back).
export type Service = { id?: string; name: string; description: string; price: number; type: string; duration: number; active: boolean; sort_order: number; offeredBy?: string[] };

export type WorkingHour = { id?: string; day_of_week: number; is_open: boolean; start_time: string | null; end_time: string | null; start_time_2: string | null; end_time_2: string | null };
// Only the narrow summary rows are loaded here (rating + visibility are all this screen needs).
export type Review = ReviewSummaryRow;
export type WebSettings = Record<string, any>;
export type UpdateSetting = (key: string, value: any) => void;
// The minimal doctor shape the editor sections read (usePractitioners().active rows).
export type ActiveDoctor = { id: string; display_name: string };
