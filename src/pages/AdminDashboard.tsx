import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import AdminLayout from "@/components/admin/AdminLayout";
import PermissionGate from "@/components/admin/PermissionGate";
import { ProfileProvider, useProfile } from "@/hooks/useProfile";
import { useClaimPendingReferral } from "@/hooks/useClaimPendingReferral";
import { PractitionersProvider } from "@/hooks/usePractitioners";

const DashboardHome = lazy(() => import("@/components/admin/DashboardHome"));
const MyWebsite = lazy(() => import("@/components/admin/MyWebsite"));
const AppointmentsPage = lazy(() => import("@/components/admin/AppointmentsPage"));
const PatientsPage = lazy(() => import("@/components/admin/PatientsPage"));
const PatientMedicalRecord = lazy(() => import("@/components/admin/PatientMedicalRecord"));
const BillingPage = lazy(() => import("@/components/admin/BillingPage"));
const SettingsPage = lazy(() => import("@/components/admin/SettingsPage"));
const PrescriptionsPage = lazy(() => import("@/components/admin/PrescriptionsPage"));
const StaffManagementPage = lazy(() => import("@/components/admin/StaffManagementPage"));
const DoctorsPage = lazy(() => import("@/components/admin/doctors/DoctorsPage"));
const ReferralPage = lazy(() => import("@/components/admin/ReferralPage"));
const SupportPage = lazy(() => import("@/components/admin/SupportPage"));
const PharmacyLayout = lazy(() => import("@/components/admin/pharmacy/PharmacyLayout"));
const PharmacyDashboard = lazy(() => import("@/components/admin/pharmacy/PharmacyDashboard"));
const PharmacyCatalogPage = lazy(() => import("@/components/admin/pharmacy/PharmacyCatalogPage"));
const PharmacySuppliersPage = lazy(() => import("@/components/admin/pharmacy/PharmacySuppliersPage"));
const PharmacyPurchaseOrdersPage = lazy(() => import("@/components/admin/pharmacy/PharmacyPurchaseOrdersPage"));
const PharmacyInventoryPage = lazy(() => import("@/components/admin/pharmacy/PharmacyInventoryPage"));
const PharmacySalesPage = lazy(() => import("@/components/admin/pharmacy/PharmacySalesPage"));
const PharmacyCompliancePage = lazy(() => import("@/components/admin/pharmacy/PharmacyCompliancePage"));
const PharmacyReportsPage = lazy(() => import("@/components/admin/pharmacy/PharmacyReportsPage"));
const PharmacyRecallPage = lazy(() => import("@/components/admin/pharmacy/PharmacyRecallPage"));

const PageFallback = () => (
  <div className="flex items-center justify-center py-24">
    <Loader2 className="h-7 w-7 animate-spin text-royal" />
  </div>
);

// Claims a referral code saved from a signup link, for the clinic owner only (never staff).
const ClaimReferralOnLogin = () => {
  const { role, loading } = useProfile();
  useClaimPendingReferral(!loading && role === "owner");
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
          <Route path="refer" element={<PermissionGate permission={null}><ReferralPage /></PermissionGate>} />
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
