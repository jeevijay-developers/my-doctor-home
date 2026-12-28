import { useEffect } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { prefetchRoute } from "@/pages/adminRouteLoaders";
import { LayoutDashboard, Globe, CalendarCheck, Users, CreditCard, Settings, LogOut, ClipboardList, UserCog, LifeBuoy, Stethoscope, Pill } from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import type { PermissionKey } from "@/lib/staffPermissions";
import { clearAdminCaches } from "@/lib/adminQuery";
import { hasDirtyGuards, requestNavigation } from "@/hooks/useUnsavedChangesGuard";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  useSidebar,
} from "@/components/ui/sidebar";

const mainItems: {
  title: string; url: string; icon: typeof LayoutDashboard; permission: PermissionKey | null; alwaysVisible?: boolean;
  // Shown only when the clinic's plan includes multiple doctors.
  multiDoctor?: boolean;
  // Staff see the item if they hold any of these (My Website also hosts Reviews, Inquiries and Blog).
  anyOf?: PermissionKey[];
  // Needs the pharmacy plan feature AND (for staff) a pharmacy.* permission: see usePharmacyAccess.
  pharmacyGated?: boolean;
  // Clinic owner only (hidden from every staff and doctor login).
  ownerOnly?: boolean;
}[] = [
  { title: "Dashboard", url: "/admin/dashboard", icon: LayoutDashboard, permission: "dashboard.view" },
  { title: "My Website", url: "/admin/my-website", icon: Globe, permission: "website.view", anyOf: ["website.view", "reviews.view", "inquiries.view", "blog.view"] },
  { title: "Appointments", url: "/admin/appointments", icon: CalendarCheck, permission: "appointments.view" },
  { title: "Patients", url: "/admin/patients", icon: Users, permission: "patients.view" },
  { title: "Prescriptions", url: "/admin/prescriptions", icon: ClipboardList, permission: "prescriptions.view" },
  { title: "Revenue", url: "/admin/billing", icon: CreditCard, permission: "billing.view" },
  { title: "Staff Management", url: "/admin/staff", icon: UserCog, permission: "staff.view" },
  { title: "Doctors", url: "/admin/doctors", icon: Stethoscope, permission: "practitioners.view", multiDoctor: true },
  { title: "Pharmacy", url: "/admin/pharmacy", icon: Pill, permission: "pharmacy.view", anyOf: ["pharmacy.view", "pharmacy.manage", "pharmacy.purchase", "pharmacy.dispense"], pharmacyGated: true },
  // Not permission-gated (matches the /admin/support route): every doctor and staff member can raise a ticket.
  { title: "Contact Support", url: "/admin/support", icon: LifeBuoy, permission: null, alwaysVisible: true },
  // Profile now lives inside Settings as a tab, so Settings is gated on
  // profile.view (not doctor-only anymore): staff who can view their own
  // profile need a way to reach it, and Settings is that page now.
  { title: "Settings", url: "/admin/settings", icon: Settings, permission: "profile.view" },
];

const AdminSidebar = () => {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const collapsed = state === "collapsed";
  const navigate = useNavigate();
  const { isStaff, can, loading } = useProfile();
  const { access, isMulti } = usePractitioners();
  const { visible: pharmacyVisible } = usePharmacyAccess();

  // On mobile/tablet the sidebar renders as an overlay Sheet (see
  // ui/sidebar.tsx) — picking a section should navigate there AND close the
  // overlay immediately, same as any other mobile drawer nav. Desktop's
  // persistent sidebar (`state`/`open`) is untouched.
  const closeMobileSidebar = () => { if (isMobile) setOpenMobile(false); };

  // While the profile/permissions fetch is still in flight, `isStaff` hasn't
  // resolved yet and defaults to false — showing every link during that
  // window, however briefly, would mean a staff member momentarily sees
  // sections they were never granted. Show nothing until it settles instead.
  const visibleItems = loading ? [] : mainItems.filter((item) => {
    // A clinic that already has 2+ active doctors keeps the page after a plan lapse.
    if (item.multiDoctor && !access?.has_feature && !isMulti) return false;
    if (item.pharmacyGated && !pharmacyVisible) return false;
    if (item.ownerOnly) return !isStaff;
    if (!isStaff || item.alwaysVisible) return true;
    if (item.anyOf) return item.anyOf.some((p) => can(p));
    if (item.permission === null) return false;
    return can(item.permission);
  });

  // After first paint, warm the three most-used pages while the browser is idle.
  useEffect(() => {
    const run = () => ["/admin/dashboard", "/admin/appointments", "/admin/patients"].forEach(prefetchRoute);
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(run);
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(run, 1500);
    return () => clearTimeout(t);
  }, []);

  // Unsaved-changes guard: when no page is dirty this only closes the mobile drawer (the link's
  // normal navigation proceeds untouched). When a page is dirty, the click is cancelled and the
  // navigation is handed to that page's confirm dialog; it runs only if the user confirms.
  const guardedNavClick = (e: React.MouseEvent, url: string) => {
    if (!hasDirtyGuards() || e.defaultPrevented) { closeMobileSidebar(); return; }
    // Let new-tab gestures (ctrl/cmd/shift/middle click) through: they don't leave this page.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    requestNavigation(() => { closeMobileSidebar(); navigate(url); });
  };

  const doLogout = async () => {
    await supabase.auth.signOut();
    clearAdminCaches();
    navigate("/");
  };
  const handleLogout = () => { requestNavigation(() => { void doLogout(); }); };

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarContent className="bg-sidebar">
        {/* Logo */}
        <div className="px-4 py-6 flex items-center gap-2">
          <Link to="/admin/dashboard" onClick={(e) => guardedNavClick(e, "/admin/dashboard")}className="inline-flex items-center">
            {!collapsed && (
              <>
                <img
                  src="/doctylia-logo.webp"
                  alt="Doctylia"
                  className="h-12 w-[134px] object-contain object-left select-none block dark:hidden"
                  draggable={false}
                  style={{ imageRendering: "-webkit-optimize-contrast" }}
                />
                <img
                  src="/doctylia-logo-dark.webp"
                  alt="Doctylia"
                  className="h-12 w-[134px] object-contain object-left select-none hidden dark:block"
                  draggable={false}
                  style={{ imageRendering: "-webkit-optimize-contrast" }}
                />
              </>
            )}
            {collapsed && (
              <span className="text-primary font-heading font-bold text-xl">D</span>
            )}
          </Link>
        </div>

        <SidebarGroup>
          <SidebarGroupLabel className="text-muted-foreground text-xs font-semibold uppercase tracking-wider">Menu</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {loading && Array.from({ length: 9 }).map((_, i) => (
                <SidebarMenuItem key={`sk-${i}`}>
                  <div className="h-11 flex items-center gap-2 px-2" aria-hidden="true">
                    <Skeleton className="h-4 w-4 rounded" />
                    {!collapsed && <Skeleton className="h-4 flex-1" />}
                  </div>
                </SidebarMenuItem>
              ))}
              {visibleItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild className="rounded-xl h-11">
                    <NavLink
                      to={item.url}
                      // Prescriptions stays highlighted on its sub-pages (New prescription, Insights).
                      end={item.url !== "/admin/prescriptions"}
                      onClick={(e) => guardedNavClick(e, item.url)}
                      onMouseEnter={() => prefetchRoute(item.url)}
                      onFocus={() => prefetchRoute(item.url)}
                      className="relative text-sidebar-foreground font-medium hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
                      activeClassName="!bg-sidebar-accent !text-sidebar-accent-foreground !font-semibold before:absolute before:left-0 before:top-2 before:bottom-2 before:w-1 before:rounded-full before:bg-sidebar-primary"
                    >
                      <item.icon className="mr-2 h-4 w-4" aria-hidden="true" />
                      <span className={collapsed ? "sr-only" : undefined}>{item.title}</span>
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

      </SidebarContent>

      <SidebarFooter className="bg-sidebar p-3 space-y-1 border-t border-sidebar-border">

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button className="flex items-center gap-2 text-sidebar-foreground hover:text-destructive hover:bg-sidebar-accent text-sm font-medium w-full px-2 py-1.5 max-lg:min-h-[44px] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
              <LogOut className="h-4 w-4" />
              <span className={collapsed ? "sr-only" : undefined}>Logout</span>
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Log out of Doctylia?</AlertDialogTitle>
              <AlertDialogDescription>You'll need to sign in again to access your dashboard.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleLogout}>Log Out</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SidebarFooter>
    </Sidebar>
  );
};

export default AdminSidebar;
