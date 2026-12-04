// Callers for the admin performance RPCs (migration 20261206120000_admin_perf_rpcs.sql).
// src/integrations/supabase/types.ts is auto-generated and does not know these functions until it is
// regenerated, so the calls go through one untyped door here. Every helper returns null when the
// function is missing (migration not applied yet), errors, or answers in an odd shape: the caller then
// runs its original query logic unchanged.
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (name: string, args: Record<string, unknown>): Promise<{ data: any; error: any }> =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (supabase as any).rpc(name, args);

const isNum = (v: unknown): boolean => v !== null && v !== "" && Number.isFinite(Number(v));

export type DashboardStatsRpc = {
  appointments: number;
  todayCount: number;
  patients: number;
  revenue: number;
  monthlyRevenue: number;
  series: { day: string; value: number }[];
  reviewCount: number;
  avgRating: number;
};

export async function fetchDashboardStats(practitionerId: string | null, includeRevenue: boolean): Promise<DashboardStatsRpc | null> {
  try {
    const { data, error } = await rpc("get_dashboard_stats", { _practitioner_id: practitionerId, _include_revenue: includeRevenue });
    if (error || !data || typeof data !== "object") return null;
    if (!isNum(data.appointments) || !isNum(data.patients) || !isNum(data.revenue) || !isNum(data.review_count) || !Array.isArray(data.series)) return null;
    return {
      appointments: Number(data.appointments),
      todayCount: Number(data.today_count) || 0,
      patients: Number(data.patients),
      revenue: Number(data.revenue),
      monthlyRevenue: Number(data.monthly_revenue) || 0,
      series: data.series.map((s: { day: string; value: unknown }) => ({ day: String(s.day), value: Number(s.value) || 0 })),
      reviewCount: Number(data.review_count),
      avgRating: Number(data.avg_rating) || 0,
    };
  } catch {
    return null;
  }
}

export type StatusCounts = { total: number; pending: number; completed: number; cancelled: number };

export async function fetchAppointmentStatusCounts(date: string | null, practitionerId: string | null): Promise<StatusCounts | null> {
  try {
    const { data, error } = await rpc("get_appointment_status_counts", { _date: date, _practitioner_id: practitionerId });
    if (error || !data || typeof data !== "object") return null;
    if (!isNum(data.total) || !isNum(data.pending) || !isNum(data.completed) || !isNum(data.cancelled)) return null;
    return { total: Number(data.total), pending: Number(data.pending), completed: Number(data.completed), cancelled: Number(data.cancelled) };
  } catch {
    return null;
  }
}

const toDateSet = (data: unknown): Set<string> | null => {
  if (!Array.isArray(data)) return null;
  const out = new Set<string>();
  for (const d of data) {
    // setof date arrives as 'YYYY-MM-DD' strings (possibly wrapped in an object by some clients).
    const v = typeof d === "string" ? d : d && typeof d === "object" ? Object.values(d as Record<string, unknown>)[0] : null;
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
    out.add(v.slice(0, 10));
  }
  return out;
};

export async function fetchAppointmentDates(from: string, to: string, practitionerId: string | null): Promise<Set<string> | null> {
  try {
    const { data, error } = await rpc("get_appointment_dates", { _from: from, _to: to, _practitioner_id: practitionerId });
    return error ? null : toDateSet(data);
  } catch {
    return null;
  }
}

export async function fetchPatientCreatedDates(from: string, to: string, practitionerId: string | null): Promise<Set<string> | null> {
  try {
    const { data, error } = await rpc("get_patient_created_dates", { _from: from, _to: to, _practitioner_id: practitionerId });
    return error ? null : toDateSet(data);
  } catch {
    return null;
  }
}

/** The calendar window for a visible month: the month itself plus a week either side (outside days). */
export function monthWindow(month: Date): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const from = new Date(month.getFullYear(), month.getMonth(), 1 - 7);
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 0 + 7);
  return { from: fmt(from), to: fmt(to) };
}
