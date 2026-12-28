// Route chunk loaders, shared by AdminDashboard (lazy) and AdminSidebar (hover/idle prefetch).
// Never import this from main.tsx/App.tsx: it would pull admin chunks into first load.
export const ROUTE_LOADERS = {
  DashboardHome: () => import("@/components/admin/DashboardHome"),
  MyWebsite: () => import("@/components/admin/MyWebsite"),
  AppointmentsPage: () => import("@/components/admin/AppointmentsPage"),
  PatientsPage: () => import("@/components/admin/PatientsPage"),
  PatientMedicalRecord: () => import("@/components/admin/PatientMedicalRecord"),
  BillingPage: () => import("@/components/admin/BillingPage"),
  SettingsPage: () => import("@/components/admin/SettingsPage"),
  PrescriptionsPage: () => import("@/components/admin/PrescriptionsPage"),
  NewPrescriptionPage: () => import("@/components/admin/NewPrescriptionPage"),
  PrescribingInsightsPage: () => import("@/components/admin/PrescribingInsightsPage"),
  StaffManagementPage: () => import("@/components/admin/StaffManagementPage"),
  DoctorsPage: () => import("@/components/admin/doctors/DoctorsPage"),
  SupportPage: () => import("@/components/admin/SupportPage"),
  PharmacyLayout: () => import("@/components/admin/pharmacy/PharmacyLayout"),
  PharmacyDashboard: () => import("@/components/admin/pharmacy/PharmacyDashboard"),
  PharmacyCatalogPage: () => import("@/components/admin/pharmacy/PharmacyCatalogPage"),
  PharmacySuppliersPage: () => import("@/components/admin/pharmacy/PharmacySuppliersPage"),
  PharmacyPurchaseOrdersPage: () => import("@/components/admin/pharmacy/PharmacyPurchaseOrdersPage"),
  PharmacyInventoryPage: () => import("@/components/admin/pharmacy/PharmacyInventoryPage"),
  PharmacySalesPage: () => import("@/components/admin/pharmacy/PharmacySalesPage"),
  PharmacyCompliancePage: () => import("@/components/admin/pharmacy/PharmacyCompliancePage"),
  PharmacyReportsPage: () => import("@/components/admin/pharmacy/PharmacyReportsPage"),
  PharmacyRecallPage: () => import("@/components/admin/pharmacy/PharmacyRecallPage"),
} as const;

// Nav url -> loader, so the sidebar can warm a chunk before the click.
export const NAV_PREFETCH: Record<string, () => Promise<unknown>> = {
  "/admin/dashboard": ROUTE_LOADERS.DashboardHome,
  "/admin/my-website": ROUTE_LOADERS.MyWebsite,
  "/admin/appointments": ROUTE_LOADERS.AppointmentsPage,
  "/admin/patients": ROUTE_LOADERS.PatientsPage,
  "/admin/prescriptions": ROUTE_LOADERS.PrescriptionsPage,
  "/admin/prescriptions/new": ROUTE_LOADERS.NewPrescriptionPage,
  "/admin/prescriptions/insights": ROUTE_LOADERS.PrescribingInsightsPage,
  "/admin/billing": ROUTE_LOADERS.BillingPage,
  "/admin/staff": ROUTE_LOADERS.StaffManagementPage,
  "/admin/doctors": ROUTE_LOADERS.DoctorsPage,
  "/admin/pharmacy": ROUTE_LOADERS.PharmacyLayout,
  "/admin/support": ROUTE_LOADERS.SupportPage,
  "/admin/settings": ROUTE_LOADERS.SettingsPage,
};

export const prefetchRoute = (url: string) => {
  try { NAV_PREFETCH[url]?.().catch(() => {}); } catch { /* ignore */ }
};
