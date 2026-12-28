import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTE_LOADERS } from "./adminRouteLoaders";
import AdminLayout from "@/components/admin/AdminLayout";
import PermissionGate from "@/components/admin/PermissionGate";
import { ProfileProvider, useProfile } from "@/hooks/useProfile";
import { useClaimPendingReferral } from "@/hooks/useClaimPendingReferral";
import { useQuery } from "@tanstack/react-query";
import { getMyMrLink } from "@/lib/mrReferralApi";
import { PractitionersProvider } from "@/hooks/usePractitioners";

const DashboardHome = lazy(ROUTE_LOADERS.DashboardHome);
const MyWebsite = lazy(ROUTE_LOADERS.MyWebsite);
const AppointmentsPage = lazy(ROUTE_LOADERS.AppointmentsPage);
const PatientsPage = lazy(ROUTE_LOADERS.PatientsPage);
const PatientMedicalRecord = lazy(ROUTE_LOADERS.PatientMedicalRecord);
const BillingPage = lazy(ROUTE_LOADERS.BillingPage);
const SettingsPage = lazy(ROUTE_LOADERS.SettingsPage);
const PrescriptionsPage = lazy(ROUTE_LOADERS.PrescriptionsPage);
const NewPrescriptionPage = lazy(ROUTE_LOADERS.NewPrescriptionPage);
const PrescribingInsightsPage = lazy(ROUTE_LOADERS.PrescribingInsightsPage);
const StaffManagementPage = lazy(ROUTE_LOADERS.StaffManagementPage);
const DoctorsPage = lazy(ROUTE_LOADERS.DoctorsPage);
const SupportPage = lazy(ROUTE_LOADERS.SupportPage);
const PharmacyLayout = lazy(ROUTE_LOADERS.PharmacyLayout);
const PharmacyDashboard = lazy(ROUTE_LOADERS.PharmacyDashboard);
const PharmacyCatalogPage = lazy(ROUTE_LOADERS.PharmacyCatalogPage);
const PharmacySuppliersPage = lazy(ROUTE_LOADERS.PharmacySuppliersPage);
const PharmacyPurchaseOrdersPage = lazy(ROUTE_LOADERS.PharmacyPurchaseOrdersPage);
const PharmacyInventoryPage = lazy(ROUTE_LOADERS.PharmacyInventoryPage);
const PharmacySalesPage = lazy(ROUTE_LOADERS.PharmacySalesPage);
const PharmacyCompliancePage = lazy(ROUTE_LOADERS.PharmacyCompliancePage);
const PharmacyReportsPage = lazy(ROUTE_LOADERS.PharmacyReportsPage);
const PharmacyRecallPage = lazy(ROUTE_LOADERS.PharmacyRecallPage);

const PageFallback = () => (
  <div className="space-y-6 py-2" aria-busy="true">
    <Skeleton className="h-8 w-56" />
    <div className="grid gap-4 md:grid-cols-3">
      <Skeleton className="h-32 rounded-xl" />
      <Skeleton className="h-32 rounded-xl" />
      <Skeleton className="h-32 rounded-xl" />
    </div>
  </div>
);

// Claims a referral code saved from a signup link, for the clinic owner only (never staff).
const ClaimReferralOnLogin = () => {
  const { role, loading } = useProfile();
  // MR gate (added with the MR referral work; teammate: please keep): one code per doctor, so the silent ?ref= claim is
  // skipped when this doctor is already linked to an MR. If the lookup fails, the claim runs as before.
  const mrLink = useQuery({ queryKey: ["my-mr-link"], queryFn: getMyMrLink, enabled: !loading && role === "owner", staleTime: 5 * 60 * 1000, retry: false });
  useClaimPendingReferral(!loading && role === "owner" && mrLink.isFetched && !mrLink.data);
  return null;
};

// Each route is wrapped in PermissionGate — the sidebar already hides links
// staff can't use, but a manually-typed URL must be blocked here too (spec
// section 8). Doctors always pass through untouched (PermissionGate is a
// no-op unless the current session is staff).
const AdminDashboard = () => (
  <ProfileProvider>
    {/* One shared fetch of the clinic's doctors for every page and the sidebar (see usePractitioners). */}
    <PractitionersProvider>
    <ClaimReferralOnLogin />
    <AdminLayout>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="dashboard" element={<PermissionGate permission="dashboard.view"><DashboardHome /></PermissionGate>} />
          <Route path="my-website" element={<PermissionGate permission={["website.view", "reviews.view", "inquiries.view", "blog.view"]}><MyWebsite /></PermissionGate>} />
          <Route path="my-website/reviews" element={<PermissionGate permission="reviews.view"><MyWebsite /></PermissionGate>} />
          <Route path="my-website/inquiries" element={<PermissionGate permission="inquiries.view"><MyWebsite /></PermissionGate>} />
          <Route path="my-website/blog" element={<PermissionGate permission="blog.view"><MyWebsite /></PermissionGate>} />
          <Route path="appointments" element={<PermissionGate permission="appointments.view"><AppointmentsPage /></PermissionGate>} />
          <Route path="patients" element={<PermissionGate permission="patients.view"><PatientsPage /></PermissionGate>} />
          <Route path="patients/:patientId" element={<PermissionGate permission="patients.view"><PatientMedicalRecord /></PermissionGate>} />
          <Route path="blog" element={<Navigate to="/admin/my-website/blog" replace />} />
          <Route path="billing" element={<PermissionGate permission="billing.view"><BillingPage /></PermissionGate>} />
          {/* Profile now lives inside Settings as a tab — this old direct URL just
              redirects there so existing bookmarks/links keep working. */}
          <Route path="profile" element={<Navigate to="/admin/settings?tab=profile" replace />} />
          <Route path="settings" element={<PermissionGate permission="profile.view"><SettingsPage /></PermissionGate>} />
          <Route path="prescriptions/new" element={<PermissionGate permission="prescriptions.create"><NewPrescriptionPage /></PermissionGate>} />
          <Route path="prescriptions/insights" element={<PermissionGate permission="prescriptions.insights"><PrescribingInsightsPage /></PermissionGate>} />
          <Route path="prescriptions" element={<PermissionGate permission="prescriptions.view"><PrescriptionsPage /></PermissionGate>} />
          <Route path="reviews" element={<Navigate to="/admin/my-website/reviews" replace />} />
          <Route path="inquiries" element={<Navigate to="/admin/my-website/inquiries" replace />} />
          <Route path="staff" element={<PermissionGate permission="staff.view"><StaffManagementPage /></PermissionGate>} />
          <Route path="doctors" element={<PermissionGate permission="practitioners.view"><DoctorsPage /></PermissionGate>} />
          {/* Not permission-gated — same as the sidebar's old Contact Support
              trigger before this became a page. There's no staff.* permission
              key for support requests, and RLS already scopes support_tickets
              to auth.uid() = doctor_id, so a staff session lands on a correctly
              empty page rather than someone else's data. */}
          {/* Owner only: PermissionGate with no permission blocks every staff and doctor login, even by typed URL. */}
          <Route path="refer" element={<Navigate to="/admin/settings?tab=account" replace />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="pharmacy" element={<PharmacyLayout />}>
            <Route index element={<PermissionGate permission="pharmacy.view"><PharmacyDashboard /></PermissionGate>} />
            <Route path="catalog" element={<PermissionGate permission="pharmacy.view"><PharmacyCatalogPage /></PermissionGate>} />
            <Route path="suppliers" element={<PermissionGate permission="pharmacy.view"><PharmacySuppliersPage /></PermissionGate>} />
            <Route path="purchase-orders" element={<PermissionGate permission="pharmacy.view"><PharmacyPurchaseOrdersPage /></PermissionGate>} />
            <Route path="inventory" element={<PermissionGate permission="pharmacy.view"><PharmacyInventoryPage /></PermissionGate>} />
            <Route path="sales" element={<PermissionGate permission="pharmacy.view"><PharmacySalesPage /></PermissionGate>} />
            <Route path="compliance" element={<PermissionGate permission="pharmacy.view"><PharmacyCompliancePage /></PermissionGate>} />
            <Route path="reports" element={<PermissionGate permission="pharmacy.view"><PharmacyReportsPage /></PermissionGate>} />
            <Route path="recall" element={<PermissionGate permission="pharmacy.manage"><PharmacyRecallPage /></PermissionGate>} />
          </Route>
          <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
        </Routes>
      </Suspense>
    </AdminLayout>
    </PractitionersProvider>
  </ProfileProvider>
);

export default AdminDashboard;

export { ROUTE_LOADERS };
