import { Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Loader2, Shield } from "lucide-react";
import SuperAdminSidebar from "./SuperAdminSidebar";
import { usePanelTheme } from "@/hooks/usePanelTheme";
import ThemeToggle from "@/components/ThemeToggle";

const titles: Record<string, string> = {
  "/superadmin/overview": "Overview",
  "/superadmin/doctors": "Doctors",
  "/superadmin/leads": "Leads",
  "/superadmin/subscriptions": "Subscriptions",
  "/superadmin/payments": "Payments & Payouts",
  "/superadmin/tickets": "Support Tickets",
  "/superadmin/moderation": "Content Moderation",
  "/superadmin/billing": "Billing",
  "/superadmin/flags": "Feature Flags",
  "/superadmin/knowledge": "Guideline knowledge",
  "/superadmin/audit-log": "Audit Log",
  "/superadmin/notifications": "Notification Testing",
  "/superadmin/mr-program": "MR Program",
  "/superadmin/referrals": "Referrals",
  "/superadmin/discounts": "Discounts & Coupons",
  "/superadmin/team": "Team",
};

const SuperAdminLayout = () => {
  const location = useLocation();
  const title = Object.entries(titles).find(([k]) => location.pathname.startsWith(k))?.[1] || "Super Admin";
  const { mode, setTheme } = usePanelTheme("doctylia-superadmin-theme");

  useEffect(() => {
    const prevTitle = document.title;
    document.title = `${title} · Super Admin | Doctylia`;
    return () => {
      document.title = prevTitle;
    };
  }, [title]);

  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full overflow-x-hidden">
        <SuperAdminSidebar />
        {/* min-w-0 stops this column's default min-width:auto from letting
            wide/unbreakable descendant content bloat it past the viewport. */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-14 flex items-center justify-between bg-background px-4 md:px-6">
            <div className="flex items-center gap-3">
              <SidebarTrigger className="text-muted-foreground hover:text-foreground" />
              <div className="hidden md:block h-5 w-px bg-border" />
              <div className="hidden md:flex items-center gap-2 text-sm">
                <Shield className="h-4 w-4 text-primary" />
                <span className="font-semibold text-foreground">{title}</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <ThemeToggle mode={mode} onChange={setTheme} />
              <span className="text-[10px] uppercase tracking-wider bg-primary text-primary-foreground px-2 py-1 rounded font-bold">
                Super Admin
              </span>
            </div>
          </header>
          <main className="flex-1 bg-background p-4 md:p-6 overflow-auto">
            {/* Every module is lazy-loaded. Without a boundary here the one at the
                app root catches the suspense and blanks the whole screen (sidebar
                and header included) on each first visit to a module. */}
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-24" role="status" aria-label="Loading">
                  <Loader2 className="h-6 w-6 animate-spin text-royal" />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
};

export default SuperAdminLayout;
