import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePlanAccess } from "@/hooks/usePlanAccess";
import { usePractitioners } from "@/hooks/usePractitioners";
import {
  CalendarCheck, Users, CreditCard, Star, Clock, ArrowRight,
  TrendingUp, Sparkles, ExternalLink, Copy, Eye, FileText,
  Stethoscope, AlertTriangle, X,
  Lightbulb, Send, Share2, IndianRupee
} from "lucide-react";
import { differenceInDays, format, subDays } from "date-fns";
import { Link, useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import UpgradeCheckoutDialog from "./UpgradeCheckoutDialog";
import StatCard, { type StatTone } from "./StatCard";
import StatusBadge from "./StatusBadge";
import PlanCard from "./PlanCard";
import MyEarningsCard from "./MyEarningsCard";
import GettingStartedCard from "./GettingStartedCard";
import DoctorProfilesNudge from "./DoctorProfilesNudge";
import { clinicToday } from "@/lib/queue";
import { fetchDashboardStats } from "@/lib/adminPerf/api";
import { summarizePlan } from "@/lib/planSummary";
import { permissionForPath, type PermissionKey } from "@/lib/staffPermissions";

// recharts is heavy and sits below the fold: it loads as its own chunk after the first paint.
const RevenueChart = lazy(() => import("./RevenueChart"));

type DashboardStats = { appointments: number; patients: number; revenue: number; todayCount: number; pendingTodayCount: number; reviewCount: number; avgRating: number };
type DashboardData = { stats: DashboardStats; today: { id: string; patient_name: string | null; service_name: string | null; chief_complaint?: string | null; appointment_type: string | null; time_slot: string | null; status: string }[]; monthlyRevenue: number; series: { day: string; value: number }[] };
const EMPTY_STATS: DashboardStats = { appointments: 0, patients: 0, revenue: 0, todayCount: 0, pendingTodayCount: 0, reviewCount: 0, avgRating: 0 };
// A burst of realtime changes (an import, a morning of check-ins) reloads once, not once per row.
const RELOAD_DEBOUNCE_MS = 1500;
// Last numbers per clinic/scope: coming back to the dashboard paints them at once and refreshes quietly.
const dashboardCache = new Map<string, DashboardData>();
export const clearDashboardCache = () => dashboardCache.clear();

// `needs` is what the login must be allowed to DO for the tip to be actionable (on top of being able to
// open the page, which comes from the route's own permission). A tip nobody here can act on is not shown.
const growthTips: { tip: string; icon: typeof Stethoscope; action: string | null; needs?: PermissionKey }[] = [
  { tip: "Add your services to get more bookings", icon: Stethoscope, action: "/admin/my-website", needs: "website.edit" },
  { tip: "Write a blog post to boost your SEO ranking", icon: FileText, action: "/admin/my-website/blog", needs: "blog.create" },
  { tip: "Upload clinic photos to build patient trust", icon: Eye, action: "/admin/my-website", needs: "website.edit" },
  { tip: "Share your website link on WhatsApp groups", icon: Send, action: null },
  { tip: "Add your qualifications to increase credibility", icon: Sparkles, action: "/admin/settings", needs: "profile.edit" },
];

const DashboardHome = () => {
  const { profile, isStaff, can, role, staffName, myPractitionerId } = useProfile();
  const { isMulti, byId } = usePractitioners();
  const isDoctorLogin = role === "doctor";
  // A doctor login in a multi-doctor clinic sees their own appointments here unless they were
  // granted "all doctors". (Convenience scoping, not a privacy boundary: appointments are
  // clinic-visible by design.)
  const ownOnly = isDoctorLogin && !can("appointments.all_doctors") && isMulti && !!myPractitionerId;
  // The profile is the owner's row for every actor in the clinic; a doctor login must be greeted
  // (and share the site) under their own name, never the owner's.
  const ownName = isDoctorLogin ? (staffName || byId(myPractitionerId)?.display_name || null) : null;
  const canSeeRevenue = can("billing.view");
  const { nearCap, appointmentsUsed, appointmentsCap } = usePlanAccess();
  const cacheKey = profile ? `${profile.id}|${ownOnly ? myPractitionerId : ""}|${canSeeRevenue ? "r" : ""}` : null;
  // Coming back to the dashboard shows the last numbers at once and refreshes them quietly.
  const cached = cacheKey ? dashboardCache.get(cacheKey) : undefined;
  const [data, setData] = useState<DashboardData | undefined>(cached);
  const [loadedKey, setLoadedKey] = useState<string | null>(cached ? cacheKey : null);
  const [tipIndex, setTipIndex] = useState(0);
  const [tipPaused, setTipPaused] = useState(false);
  const [urgentBannerDismissed, setUrgentBannerDismissed] = useState(false);
  const loaded = !!data && loadedKey === cacheKey;
  const stats = data?.stats ?? EMPTY_STATS;
  const todayAppointments = data?.today ?? [];
  const monthlyRevenue = data?.monthlyRevenue ?? 0;
  const revenueSeries = data?.series ?? [];

  const loadDashboard = () => {
    if (!profile || !cacheKey) return;
    const id = profile.id;
    const key = cacheKey;
    const today = clinicToday();
    const thirtyDaysAgoDate = subDays(new Date(), 29);
    const thirtyDaysAgo = format(thirtyDaysAgoDate, "yyyy-MM-dd");
    // The instant the database used for `created_at >= '<date>T00:00:00'` (session time zone is UTC).
    const monthStartMs = Date.parse(`${thirtyDaysAgo}T00:00:00Z`);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mine = (q: any) => (ownOnly && myPractitionerId ? q.eq("practitioner_id", myPractitionerId) : q);

    const scopedPractitioner = ownOnly && myPractitionerId ? myPractitionerId : null;
    // Server-side totals (one call, no row limit); null (function not deployed yet, or an odd answer)
    // means the original queries below run exactly as before.
    Promise.all([
      fetchDashboardStats(scopedPractitioner, canSeeRevenue),
      // Only the columns the schedule shows.
      mine(supabase.from("appointments").select("id, patient_name, service_name, chief_complaint, appointment_type, time_slot, status").eq("doctor_id", id).eq("date", today)).order("time_slot"),
    ]).then(async ([rpcStats, todayRes]) => {
      const todayData = todayRes.data || [];
      // Today's Schedule only shows what's still outstanding — not yet
      // completed, cancelled, or a no-show — so a doctor scanning it sees
      // what actually needs their attention today.
      const pendingToday = todayData.filter((a: any) => a.status === "pending" || a.status === "confirmed");

      let appointments: number; let patients: number; let revenue: number; let reviewCount: number; let avgRating: number;
      let monthTotal: number; let series: { day: string; value: number }[];
      if (rpcStats) {
        ({ appointments, patients, revenue, reviewCount, avgRating } = rpcStats);
        monthTotal = rpcStats.monthlyRevenue;
        series = rpcStats.series.map((s) => ({ day: format(new Date(`${s.day}T00:00:00`), "MMM d"), value: s.value }));
      } else {
        const [apptRes, patRes, revRes, reviewsRes] = await Promise.all([
          mine(supabase.from("appointments").select("id", { count: "exact", head: true }).eq("doctor_id", id)),
          // Booked-but-never-seen people (auto-created, zero visits) are not patients yet. A doctor login
          // (own-numbers mode) counts the patients their doctor has seen, via the doctors-per-patient view.
          (ownOnly && myPractitionerId
            ? supabase.from("patients_with_doctors").select("id", { count: "exact", head: true }).eq("doctor_id", id)
                .or("auto_created.eq.false,total_visits.gt.0").contains("practitioner_ids", [myPractitionerId])
            : supabase.from("patients").select("id", { count: "exact", head: true }).eq("doctor_id", id)
                .or("auto_created.eq.false,total_visits.gt.0")),
          // Revenue is sourced from the persisted invoices table so it survives appointment / patient
          // deletions. One query serves both the all-time total and the 30-day chart.
          canSeeRevenue ? (supabase.from("invoices" as any) as any).select("amount, created_at").eq("doctor_id", id) : Promise.resolve({ data: [] }),
          // Overall review stats — every review regardless of visibility, same
          // as ReviewsManagePage's own average, so the two numbers always match.
          // A doctor login sees the reviews written for them (reviews for the clinic as a whole stay with the owner).
          mine(supabase.from("reviews").select("rating").eq("doctor_id", id)),
        ]);
        const invoiceRows: any[] = revRes.data || [];
        revenue = invoiceRows.reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0);
        const reviewRows = reviewsRes.data || [];
        reviewCount = reviewRows.length;
        avgRating = reviewRows.length > 0 ? reviewRows.reduce((s: number, r: any) => s + Number(r.rating || 0), 0) / reviewRows.length : 0;
        appointments = apptRes.count || 0;
        patients = patRes.count || 0;

        // Build a 30-day daily revenue series for the Monthly Revenue chart
        const buckets = new Map<string, number>();
        for (let i = 29; i >= 0; i--) {
          buckets.set(format(subDays(new Date(), i), "yyyy-MM-dd"), 0);
        }
        monthTotal = 0;
        invoiceRows.forEach((r: any) => {
          if (!(new Date(r.created_at).getTime() >= monthStartMs)) return;
          const k = format(new Date(r.created_at), "yyyy-MM-dd");
          const amt = Number(r.amount) || 0;
          if (buckets.has(k)) buckets.set(k, (buckets.get(k) || 0) + amt);
          monthTotal += amt;
        });
        series = Array.from(buckets.entries()).map(([day, value]) => ({ day: format(new Date(day), "MMM d"), value }));
      }
      const next: DashboardData = {
        stats: {
          appointments,
          patients,
          revenue,
          todayCount: todayData.length,
          pendingTodayCount: pendingToday.length,
          reviewCount,
          avgRating,
        },
        today: pendingToday.slice(0, 6),
        monthlyRevenue: monthTotal,
        series,
      };
      dashboardCache.set(key, next);
      // Only paint the answer if it is still for the scope on screen.
      if (key === latestKey.current) { setData(next); setLoadedKey(key); }
    });
  };
  // The latest loader/scope in refs so the debounced realtime handler never runs a stale closure.
  const loadRef = useRef<() => void>(() => {});
  const latestKey = useRef<string | null>(cacheKey);
  loadRef.current = loadDashboard;
  latestKey.current = cacheKey;

  // First load, and a switch of clinic / doctor scope: show that scope's cached numbers (or skeletons) at once.
  useEffect(() => {
    const c = cacheKey ? dashboardCache.get(cacheKey) : undefined;
    setData(c);
    setLoadedKey(c ? cacheKey : null);
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  // Realtime: refresh dashboard when appointments/patients/invoices change. A burst of changes
  // triggers ONE reload, not one per row.
  useEffect(() => {
    if (!profile) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => loadRef.current(), RELOAD_DEBOUNCE_MS);
    };
    const channel = supabase.channel(`dash-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments", filter: `doctor_id=eq.${profile.id}` }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "patients", filter: `doctor_id=eq.${profile.id}` }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices", filter: `doctor_id=eq.${profile.id}` }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "reviews", filter: `doctor_id=eq.${profile.id}` }, reload)
      .subscribe();
    return () => { if (timer) clearTimeout(timer); supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  // Only tips this login can act on: it must be allowed to open the page the button goes to, and to do
  // the thing the tip suggests (a doctor login has neither website nor blog access, so never sees those).
  const visibleTips = growthTips.filter((t) =>
    (!t.action || !permissionForPath(t.action) || can(permissionForPath(t.action) as PermissionKey))
    && (!t.needs || can(t.needs)));

  // Rotate tips
  useEffect(() => {
    if (visibleTips.length < 2 || tipPaused) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setTipIndex((i) => (i + 1) % visibleTips.length), 8000);
    return () => clearInterval(timer);
  }, [visibleTips.length, tipPaused]);




  // Length of this doctor's own trial (start to end), so nothing here hard-codes a number of days.
  const trialTotalDays = profile?.trial_start && profile?.trial_end
    ? Math.max(1, Math.round((new Date(profile.trial_end).getTime() - new Date(profile.trial_start).getTime()) / 86400000))
    : null;
  const daysLeft = profile?.trial_end
    ? Math.max(0, Math.ceil((new Date(profile.trial_end).getTime() - Date.now()) / 86400000))
    : trialTotalDays ?? 0;
  const trialProgress = trialTotalDays ? Math.min(100, Math.max(0, ((trialTotalDays - daysLeft) / trialTotalDays) * 100)) : 0;

  // Separate, more urgent nudge from the small "Free Trial" widget above —
  // only appears in the trial's final 24h, dismissible per browser tab
  // session (sessionStorage, not permanently) so it resurfaces next visit
  // if the doctor still hasn't upgraded.
  const trialMsRemaining = profile?.trial_end ? new Date(profile.trial_end).getTime() - Date.now() : null;
  const isTrialEndingSoon = profile?.plan_status === "trial" && trialMsRemaining !== null && trialMsRemaining > 0 && trialMsRemaining <= 24 * 60 * 60 * 1000;
  const dismissKey = profile ? `trial-ending-banner-dismissed-${profile.id}` : null;

  useEffect(() => {
    if (!dismissKey) return;
    setUrgentBannerDismissed(sessionStorage.getItem(dismissKey) === "1");
  }, [dismissKey]);

  const dismissUrgentBanner = () => {
    if (dismissKey) sessionStorage.setItem(dismissKey, "1");
    setUrgentBannerDismissed(true);
  };

  const statCards: { icon: typeof CalendarCheck; label: string; value: string; sub: string; to: string; tone: StatTone }[] = [
    { icon: CalendarCheck, label: "Appointments", value: String(stats.appointments), sub: `${stats.todayCount} today${ownOnly ? " (yours)" : ""}`, to: "/admin/appointments", tone: "primary" },
    { icon: Users, label: "Patients", value: String(stats.patients), sub: ownOnly ? "Your patients" : "All time", to: "/admin/patients", tone: "navy" },
    ...(canSeeRevenue ? [{ icon: CreditCard, label: "Revenue", value: `₹${stats.revenue.toLocaleString("en-IN")}`, sub: "Paid appointments", to: "/admin/billing", tone: "teal" as StatTone }] : []),
    {
      icon: Star, label: "Reviews",
      value: stats.reviewCount > 0 ? stats.avgRating.toFixed(1) : "—",
      sub: stats.reviewCount > 0 ? `${stats.reviewCount} review${stats.reviewCount === 1 ? "" : "s"}` : "No reviews yet",
      to: "/admin/my-website/reviews", tone: "warning",
    },
  ];

  // Everyone shares the clinic link: a clinic has one website, no per-doctor pages.
  const liveUrl = profile?.slug ? `${window.location.origin}/dr/${profile.slug}` : null;
  const defaultShareMessage = liveUrl
    ? `🏥 Book your appointment online with ${ownName || profile?.full_name || "Dr."}\n\n${liveUrl}`
    : "";
  const [shareMessage, setShareMessage] = useState(defaultShareMessage);
  const [lastDefaultShareMessage, setLastDefaultShareMessage] = useState(defaultShareMessage);
  if (defaultShareMessage !== lastDefaultShareMessage) {
    setShareMessage(defaultShareMessage);
    setLastDefaultShareMessage(defaultShareMessage);
  }
  const weekDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const barHeights = [35, 55, 40, 70, 85, 60, 45];
  const currentTip = visibleTips.length > 0 ? visibleTips[tipIndex % visibleTips.length] : null;

  return (
    <div className="max-w-7xl 2xl:max-w-[1600px] mx-auto w-full flex flex-col gap-2 lg:gap-2.5 xl:gap-3 lg:min-h-[max(600px,calc(100dvh-7rem))]">
      {/* Welcome Banner */}  
      <div className="relative overflow-hidden rounded-2xl p-4 md:p-5 shrink-0 bg-banner">
        <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="h-5 w-5 text-spark-bright" aria-hidden="true" />
              <span className="text-sm font-medium text-white/85">{format(new Date(), "EEEE, MMMM d, yyyy")}</span>
            </div>
            <h1 className="font-heading font-extrabold text-2xl text-white">
              Welcome back, {isDoctorLogin ? (ownName || "Doctor") : (profile?.full_name?.split(" ")[0] || "Doctor")}
            </h1>
            <p className="text-white/80 mt-0.5 text-sm">Here's what's happening with your practice today.</p>
          </div>
          {profile?.plan_status === "trial" && !isStaff && summarizePlan(profile).kind === "trial" && (
            <div className="bg-white/10 backdrop-blur-sm border border-white/20 rounded-xl p-4 min-w-[220px]">
              <div className="flex items-center gap-2 mb-2">
                <Clock className="h-4 w-4 text-spark-bright" aria-hidden="true" />
                <span className="text-sm font-semibold text-white">Free Trial</span>
              </div>
              <Progress value={trialProgress} className="h-2 bg-white/20 mb-2 [&>div]:bg-spark" />
              <p className="text-xs text-white/80">
                <span className="text-white font-bold tabular-nums">{daysLeft} day{daysLeft !== 1 ? "s" : ""}</span> remaining
              </p>
            </div>
          )}
          {!isStaff && <PlanCard />}
        </div>
      </div>

      {/* Setup checklist: renders nothing for staff or once every step is done */}
      <div className="shrink-0 empty:hidden">
        <GettingStartedCard />
      </div>

      <DoctorProfilesNudge />

      {isTrialEndingSoon && !isStaff && !urgentBannerDismissed && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-destructive flex-shrink-0" />
            <p className="text-sm text-foreground">
              Your free trial ends in less than 24 hours — upgrade now to avoid losing access to your dashboard.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <UpgradeCheckoutDialog targetTier="pro" trigger={<Button size="sm" variant="outline">Upgrade Pro</Button>} />
            <UpgradeCheckoutDialog targetTier="premium" trigger={<Button size="sm" className="bg-royal hover:bg-royal/90">Upgrade Premium</Button>} />
            <button
              onClick={dismissUrgentBanner}
              aria-label="Dismiss"
              className="w-7 h-7 rounded-lg hover:bg-destructive/10 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {nearCap && (
        <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm text-foreground">
            You've used <strong>{appointmentsUsed}/{appointmentsCap}</strong> appointments this month — upgrade to Premium for unlimited.
          </p>
        </div>
      )}

      {/* Stats Grid */}
      <div className={`grid grid-cols-2 gap-3 shrink-0 ${statCards.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {statCards.map((s) => <StatCard key={s.label} {...s} loading={!loaded} />)}
      </div>

      {/* A doctor login without billing access sees only their own totals, if the owner switched it on. */}
      {isDoctorLogin && !canSeeRevenue && <MyEarningsCard />}

      {/* Growth Tip Banner */}
      {/* Lime is a fill/accent; `text-spark` resolves to its readable ink tone (raw lime on white is ~1.5:1) */}
      {currentTip && <Card className="border-spark/40 bg-spark/10 shadow-none shrink-0" onMouseEnter={() => setTipPaused(true)} onMouseLeave={() => setTipPaused(false)} onFocus={() => setTipPaused(true)} onBlur={() => setTipPaused(false)}>
        <CardContent className="p-3 pt-3 flex flex-row items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-spark/30 flex items-center justify-center flex-shrink-0">
            <Lightbulb className="h-[18px] w-[18px] text-spark" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-spark">Growth tip</p>
            <p className="text-sm font-medium text-foreground truncate">{currentTip.tip}</p>
          </div>
          {currentTip.action && (
            <Link to={currentTip.action}>
              <Button size="sm" variant="outline" className="text-xs border-spark/40 bg-card text-spark hover:bg-spark/20 hover:text-spark flex-shrink-0 h-9">
                Do it <ArrowRight className="h-3.5 w-3.5 ml-1" aria-hidden="true" />
              </Button>
            </Link>
          )}
        </CardContent>
      </Card>}

      {/* Main two-column layout:
          LEFT  = Today's Schedule (spans full height of right column)
          RIGHT = Monthly Revenue (top) + Share Your Website (bottom), equally split */}
      <div className="grid gap-3 lg:grid-cols-2 lg:flex-1 lg:min-h-[420px] lg:grid-rows-[minmax(0,1fr)]">
        {/* LEFT — Today's Schedule */}
        <Card className="rounded-2xl flex flex-col min-w-0 lg:min-h-0">
          <CardHeader className="pb-3 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg">Today's Schedule</CardTitle>
                {stats.pendingTodayCount > 0 && (
                  <Badge variant="secondary" className="text-xs font-semibold bg-primary/10 text-primary tabular-nums">{stats.pendingTodayCount}</Badge>
                )}
              </div>
              <Link to="/admin/appointments" className="text-sm text-primary flex items-center gap-1 hover:underline font-medium">
                View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="flex-1 min-h-[240px] lg:min-h-0 lg:overflow-y-auto">
            {!loaded ? (
              <div className="space-y-4" aria-busy="true" aria-label="Loading today's schedule">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center gap-3 p-3">
                    <Skeleton className="h-9 w-9 rounded-full shrink-0" />
                    <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
                    <Skeleton className="h-4 w-12" />
                  </div>
                ))}
              </div>
            ) : todayAppointments.length === 0 ? (
              <div className="text-center py-10">
                <div className="w-16 h-16 rounded-2xl bg-royal/5 flex items-center justify-center mx-auto mb-3">
                  <CalendarCheck className="h-8 w-8 text-primary/40" aria-hidden="true" />
                </div>
                <p className="text-foreground text-sm font-medium">
                  {stats.todayCount > 0 ? "All of today's appointments are done" : "No appointments for today"}
                </p>
                <p className="text-muted-foreground text-xs mt-1">Your upcoming bookings will appear here</p>
              </div>
            ) : (
              <div className="space-y-1">
                {todayAppointments.map((a, i) => (
                  <div key={a.id} className="flex gap-4 group">
                    <div className="flex flex-col items-center">
                      <div className={`w-3 h-3 rounded-full border-2 flex-shrink-0 ${
                        a.status === "completed" ? "border-success bg-success" :
                        a.status === "confirmed" ? "border-royal bg-royal" :
                        "border-warning bg-warning"
                      }`} />
                      {i < todayAppointments.length - 1 && <div className="w-0.5 flex-1 bg-border min-h-[40px]" />}
                    </div>
                    <div className="flex-1 min-w-0 pb-4 flex items-start justify-between gap-3 p-3 -mt-1 rounded-xl group-hover:bg-secondary/60 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-sm font-bold text-primary flex-shrink-0">
                          {a.patient_name?.charAt(0)?.toUpperCase() || "P"}
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium text-sm text-foreground truncate">{a.patient_name}</div>
                          <div className="text-xs text-muted-foreground truncate">{a.service_name} · {a.appointment_type}</div>
                          {a.chief_complaint && <div className="text-xs text-foreground truncate">{a.chief_complaint}</div>}
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 flex-shrink-0">
                        <span className="text-sm font-semibold text-foreground tabular-nums">{a.time_slot?.slice(0, 5)}</span>
                        <StatusBadge status={a.status} />
                      </div>
                    </div>
                  </div>
                ))}
                {stats.pendingTodayCount > todayAppointments.length && (
                  <Link to="/admin/appointments" className="block pt-1 text-center text-sm font-medium text-primary hover:underline">
                    +{stats.pendingTodayCount - todayAppointments.length} more
                  </Link>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* RIGHT — Monthly Revenue + Share Your Website, stacked and equally sized
            so their combined height matches Today's Schedule on the left */}
        <div className="flex flex-col gap-3 min-w-0 lg:min-h-0">
          {/* Monthly Revenue */}
          {canSeeRevenue && (
          <Card className="rounded-2xl flex flex-col lg:flex-1 lg:min-h-0">
            <CardHeader className="pb-2 shrink-0">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2">
                  <IndianRupee className="h-4 w-4 text-teal" aria-hidden="true" /> Monthly Revenue
                </CardTitle>
                <span className="text-base font-heading font-bold text-foreground tabular-nums">
                  ₹{monthlyRevenue.toLocaleString("en-IN")}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">Last 30 days</p>
            </CardHeader>
            <CardContent className="pt-0 pb-3 flex flex-col lg:flex-1 lg:min-h-0">
              <div className="w-full h-[220px] lg:h-auto lg:flex-1 lg:min-h-[120px]" role="img" aria-label={`Daily revenue for the last 30 days, total ₹${monthlyRevenue.toLocaleString("en-IN")}`}>
                {loaded ? (
                  <Suspense fallback={<Skeleton className="h-full w-full rounded-lg" />}>
                    <RevenueChart data={revenueSeries} />
                  </Suspense>
                ) : <Skeleton className="h-full w-full rounded-lg" />}
              </div>
              {loaded && revenueSeries.length > 0 && (
                <table className="sr-only">
                  <caption>Daily revenue for the last 30 days, total ₹{monthlyRevenue.toLocaleString("en-IN")}</caption>
                  <thead><tr><th scope="col">Day</th><th scope="col">Revenue (₹)</th></tr></thead>
                  <tbody>
                    {revenueSeries.map((p) => (
                      <tr key={p.day}><th scope="row">{p.day}</th><td>{p.value.toLocaleString("en-IN")}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
          )}

          {/* Share Your Website */}
          <Card className="rounded-2xl border-l-4 border-l-success flex flex-col lg:shrink-0">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Share2 className="h-4 w-4 text-success" aria-hidden="true" /> Share Your Website
              </CardTitle>
            </CardHeader>
            <CardContent>
              {liveUrl ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Share your website with patients via WhatsApp to get more bookings!
                  </p>
                  <Textarea
                    value={shareMessage}
                    onChange={(e) => setShareMessage(e.target.value)}
                    onInput={(e) => {
                      const el = e.currentTarget;
                      el.style.height = "auto";
                      el.style.height = `${el.scrollHeight}px`;
                    }}
                    className="bg-secondary rounded-lg p-3 text-sm text-foreground resize-none overflow-hidden"
                    rows={3}
                  />
                  <div className="flex gap-2">
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1"
                    >
                      <Button size="sm" className="w-full bg-success hover:bg-success/90 text-xs h-9">
                        <Send className="h-3 w-3 mr-1" /> Share on WhatsApp
                      </Button>
                    </a>
                    <Button variant="outline" size="sm" className="text-xs h-9" onClick={() => { navigator.clipboard.writeText(shareMessage); toast.success("Message copied!"); }}>
                      <Copy className="h-3 w-3 mr-1" /> Copy
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="min-h-[96px] flex items-center justify-center">
                  <p className="text-sm text-muted-foreground text-center">Complete onboarding to share your website</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

    </div>
  );
};

export default DashboardHome;
