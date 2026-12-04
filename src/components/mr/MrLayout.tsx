import { NavLink, Outlet } from "react-router-dom";
import { IndianRupee, Layers, LayoutDashboard, LogOut, Stethoscope, UserRound } from "lucide-react";
import doctyliaLogo from "@/assets/doctylia-logo.webp";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useMrProfile } from "@/hooks/useMrProfile";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/mr", label: "Home", icon: LayoutDashboard, end: true },
  { to: "/mr/doctors", label: "My Doctors", icon: Stethoscope, end: false },
  { to: "/mr/money", label: "Money", icon: IndianRupee, end: false },
  { to: "/mr/plans", label: "Plans", icon: Layers, end: false },
  { to: "/mr/profile", label: "Profile", icon: UserRound, end: false },
] as const;

const logout = () => supabase.auth.signOut().then(() => (window.location.href = "/auth"));

// Sidebar on desktop, bottom tab bar on mobile. The page background is the Doctylia pale blue.
const MrLayout = () => {
  const { profile } = useMrProfile();

  return (
    <div className="min-h-screen bg-[#F0F7FF] font-body text-foreground">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-white px-4">
        <img src={doctyliaLogo} alt="Doctylia" className="h-7 w-auto" />
        <div className="flex items-center gap-3">
          <span className="max-w-[10rem] truncate text-sm font-medium text-navy sm:max-w-xs">
            {profile?.full_name ?? ""}
          </span>
          <Button variant="outline" size="sm" onClick={logout} className="gap-1.5">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Log out</span>
            <span className="sr-only sm:hidden">Log out</span>
          </Button>
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl">
        <nav aria-label="MR dashboard" className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-56 shrink-0 flex-col gap-1 p-4 md:flex">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  isActive ? "bg-royal text-white" : "text-navy hover:bg-white",
                )
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>

        <main className="min-w-0 flex-1 p-4 pb-24 md:p-6 md:pb-6">
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="MR dashboard"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-white md:hidden"
      >
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium",
                isActive ? "text-royal" : "text-muted-foreground",
              )
            }
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
};

export default MrLayout;
