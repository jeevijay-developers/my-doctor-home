import { Suspense, lazy, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import MaintenanceGate from "./components/MaintenanceGate";
import Analytics from "./components/shared/Analytics";
import { DIRECTORY_HIDDEN } from "./lib/siteSwitches";
import { captureReferralFromUrl } from "./lib/referralsDiscounts/capture";

// Lazy: its sections (carousel, pricing, case studies) are ~100 kB the doctor pages never use.
// main.tsx starts this download at "/" so the marketing page does not wait for the router.
// Not needed to paint the first screen: loaded after it (keeps their libraries out of the entry bundle).
const Sonner = lazy(() => import("@/components/ui/sonner").then((m) => ({ default: m.Toaster })));
const Toaster = lazy(() => import("@/components/ui/toaster").then((m) => ({ default: m.Toaster })));
const ProtectedRoute = lazy(() => import("./components/ProtectedRoute"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const FeaturesPage = lazy(() => import("./pages/FeaturesPage"));
const MarketingPage = lazy(() => import("./pages/MarketingPage"));
const PricingPage = lazy(() => import("./pages/PricingPage"));
const ContactPage = lazy(() => import("./pages/ContactPage"));
const DemoPage = lazy(() => import("./pages/DemoPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const Auth = lazy(() => import("./pages/Auth"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const DoctorPublicPage = lazy(() => import("./pages/DoctorPublicPage"));
const LegacyDoctorRedirect = lazy(() => import("./components/doctor/LegacyDoctorRedirect"));
const DoctorDirectory = lazy(() => import("./pages/DoctorDirectory"));
const HealthArticlesHub = lazy(() => import("./pages/HealthArticlesHub"));
const BlogListPage = lazy(() => import("./pages/BlogListPage"));
const BlogPostPage = lazy(() => import("./pages/BlogPostPage"));
const QueueDisplay = lazy(() => import("./pages/QueueDisplay"));
const SharedPrescription = lazy(() => import("./pages/SharedPrescription"));
const RxVerify = lazy(() => import("./pages/RxVerify"));
const OAuthConsent = lazy(() => import("./pages/OAuthConsent"));
const SuperAdminRoute = lazy(() => import("./components/SuperAdminRoute"));
const SuperAdminLayout = lazy(() => import("./components/superadmin/SuperAdminLayout"));
const SAOverview = lazy(() => import("./components/superadmin/SAOverview"));
const SADoctors = lazy(() => import("./components/superadmin/SADoctors"));
const SADoctorDetail = lazy(() => import("./components/superadmin/SADoctorDetail"));
const SALeads = lazy(() => import("./components/superadmin/SALeads"));
const SASubscriptions = lazy(() => import("./components/superadmin/SASubscriptions"));
const SATickets = lazy(() => import("./components/superadmin/SATickets"));
const SAModeration = lazy(() => import("./components/superadmin/SAModeration"));
const SABilling = lazy(() => import("./components/superadmin/SABilling"));
const SAPayments = lazy(() => import("./components/superadmin/SAPayments"));
const SAFlags = lazy(() => import("./components/superadmin/SAFlags"));
const SAKnowledge = lazy(() => import("./components/superadmin/SAKnowledge"));
const SAAuditLog = lazy(() => import("./components/superadmin/SAAuditLog"));
const SANotificationTesting = lazy(() => import("./components/superadmin/SANotificationTesting"));
const SATeam = lazy(() => import("./components/superadmin/SATeam"));
const SAPlanRequests = lazy(() => import("./components/superadmin/SAPlanRequests"));
const SAMrProgram = lazy(() => import("./components/superadmin/SAMrProgram"));
const SAMrDetail = lazy(() => import("./components/superadmin/SAMrDetail"));
const SAReferrals = lazy(() => import("./components/superadmin/SAReferrals"));
const SADiscounts = lazy(() => import("./components/superadmin/SADiscounts"));
const SAPermissionGate = lazy(() => import("./components/superadmin/SAPermissionGate"));
const MrRoute = lazy(() => import("./components/MrRoute"));
const MrOnboarding = lazy(() => import("./pages/MrOnboarding"));
const MrDashboard = lazy(() => import("./pages/MrDashboard"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const RouteFallback = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <Loader2 className="h-7 w-7 animate-spin text-royal" />
  </div>
);

// Cross-page nav links (e.g. the footer's "About Us") land you at whatever
// scroll position the target page's route last rendered at — React Router
// doesn't reset scroll on navigation the way a full page load does. This
// resets to the top on every route change; a hash present in the URL (the
// "/#section" links LandingNavbar/LandingFooter use) is left alone, since
// LandingPage's own effect scrolls those to the target section instead.
const ScrollToTop = () => {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) return;
    window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
};

// A shared signup link (?ref=CODE) is remembered on whatever page the visitor lands on.
captureReferralFromUrl();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Suspense fallback={null}>
        <Toaster />
        <Sonner />
      </Suspense>
      <BrowserRouter>
        <ScrollToTop />
        <Analytics />
        <MaintenanceGate>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/features" element={<FeaturesPage />} />
              <Route path="/clinic-management-software" element={<MarketingPage />} />
              <Route path="/doctor-website" element={<MarketingPage />} />
              <Route path="/solutions" element={<MarketingPage />} />
              <Route path="/solutions/:slug" element={<MarketingPage />} />
              <Route path="/clinic-software-for/:slug" element={<MarketingPage />} />
              <Route path="/doctor-website-in/:slug" element={<MarketingPage />} />
              <Route path="/compare/:slug" element={<MarketingPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/demo" element={<DemoPage />} />
              <Route path="/terms" element={<TermsOfService />} />
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/refund-policy" element={<RefundPolicy />} />
              <Route path="/.lovable/oauth/consent" element={<OAuthConsent />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/staff-login" element={<Navigate to="/auth?mode=login" replace />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/onboarding" element={<ProtectedRoute><Onboarding /></ProtectedRoute>} />
              <Route path="/admin/*" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
                <Route path="/mr/onboarding" element={<MrRoute requireOnboarding={false}><MrOnboarding /></MrRoute>} />
                <Route path="/mr/*" element={<MrRoute><MrDashboard /></MrRoute>} />
              <Route path="/superadmin" element={<SuperAdminRoute><SuperAdminLayout /></SuperAdminRoute>}>
                <Route index element={<Navigate to="overview" replace />} />
                <Route path="overview" element={<SAPermissionGate permission={"overview.view"}><SAOverview /></SAPermissionGate>} />
                <Route path="doctors" element={<SAPermissionGate permission={"doctors.view"}><SADoctors /></SAPermissionGate>} />
                <Route path="doctors/:id" element={<SAPermissionGate permission={"doctors.view"}><SADoctorDetail /></SAPermissionGate>} />
                <Route path="leads" element={<SAPermissionGate permission={"leads.view"}><SALeads /></SAPermissionGate>} />
                <Route path="subscriptions" element={<SAPermissionGate permission={"subscriptions.view"}><SASubscriptions /></SAPermissionGate>} />
                <Route path="plan-requests" element={<SAPermissionGate permission={"plan_requests.view"}><SAPlanRequests /></SAPermissionGate>} />
                <Route path="mr-program" element={<SAPermissionGate permission={"mr.view"}><SAMrProgram /></SAPermissionGate>} />
                <Route path="mr-program/:id" element={<SAPermissionGate permission={"mr.view"}><SAMrDetail /></SAPermissionGate>} />
                <Route path="referrals" element={<SAPermissionGate permission={"referrals.view"}><SAReferrals /></SAPermissionGate>} />
                <Route path="discounts" element={<SAPermissionGate permission={"discounts.view"}><SADiscounts /></SAPermissionGate>} />
                <Route path="tickets" element={<SAPermissionGate permission={"tickets.view"}><SATickets /></SAPermissionGate>} />
                <Route path="moderation" element={<SAPermissionGate permission={"moderation.view"}><SAModeration /></SAPermissionGate>} />
                <Route path="billing" element={<SAPermissionGate permission={"billing.view"}><SABilling /></SAPermissionGate>} />
                <Route path="payments" element={<SAPermissionGate permission={"payments.view"}><SAPayments /></SAPermissionGate>} />
                <Route path="flags" element={<SAPermissionGate permission={"flags.view"}><SAFlags /></SAPermissionGate>} />
                <Route path="knowledge" element={<SAPermissionGate permission={"flags.view"}><SAKnowledge /></SAPermissionGate>} />
                <Route path="audit-log" element={<SAPermissionGate permission={"audit.view"}><SAAuditLog /></SAPermissionGate>} />
                <Route path="notifications" element={<SAPermissionGate permission={"notifications.view"}><SANotificationTesting /></SAPermissionGate>} />
                <Route path="team" element={<SAPermissionGate permission={null}><SATeam /></SAPermissionGate>} />
              </Route>
              {DIRECTORY_HIDDEN ? (
                <Route path="/doctors/*" element={<Navigate to="/" replace />} />
              ) : (
                <>
                  <Route path="/doctors" element={<DoctorDirectory />} />
                  <Route path="/doctors/:city" element={<DoctorDirectory />} />
                  <Route path="/doctors/:city/:specialty" element={<DoctorDirectory />} />
                </>
              )}
              <Route path="/health-articles" element={<HealthArticlesHub />} />
              <Route path="/health-articles/:category" element={<HealthArticlesHub />} />
              <Route path="/dr/:slug" element={<DoctorPublicPage />} />
              <Route path="/dr/:slug/doctor/:doctorSlug" element={<LegacyDoctorRedirect />} />
              <Route path="/dr/:slug/blog" element={<BlogListPage />} />
              <Route path="/dr/:slug/blog/:postId" element={<BlogPostPage />} />
              <Route path="/dr/:slug/manage" element={<DoctorPublicPage openManage />} />
              <Route path="/dr/:slug/queue" element={<QueueDisplay />} />
              <Route path="/rx/:token" element={<SharedPrescription />} />
              <Route path="/rx-verify/:code" element={<RxVerify />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </MaintenanceGate>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
