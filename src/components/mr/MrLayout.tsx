import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { IndianRupee, Layers, LayoutDashboard, LifeBuoy, LogOut, MoreHorizontal, Stethoscope, UserRound } from "lucide-react";
import doctyliaLogo from "@/assets/doctylia-logo-mr.webp";
import MrLogoutDialog from "@/components/mr/MrLogoutDialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMrProfile } from "@/hooks/useMrProfile";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/mr", label: "Home", icon: LayoutDashboard, end: true },
  { to: "/mr/doctors", label: "My Doctors", icon: Stethoscope, end: false },
  { to: "/mr/money", label: "Money", icon: IndianRupee, end: false },
  { to: "/mr/plans", label: "Plans", icon: Layers, end: false },
  { to: "/mr/profile", label: "Profile", icon: UserRound, end: false },
  { to: "/mr/support", label: "Contact Support", icon: LifeBuoy, end: false },
] as const;

// The phone bar keeps the five main tabs; Support and Log out live under "More" so six tabs never crowd it.
const MOBILE_TABS = TABS.slice(0, 5);

const initialsOf = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");

// Logo + lime MR pill. The logo keeps its own proportions (fixed height, auto width).
const Brand = () => (
  <div className="flex items-center gap-2">
    <img src={doctyliaLogo} alt="Doctylia" className="h-9 w-auto" />
    <span className="rounded-full bg-[#C6E234] px-2 py-0.5 text-[11px] font-bold text-[#0D1B6E]">MR</span>
  </div>
);

// White sidebar on desktop; a slim top bar plus bottom tab bar on mobile.
const MrLayout = () => {
  const { profile } = useMrProfile();
  const place = [profile?.city, profile?.state].filter(Boolean).join(", ");
  const [logoutOpen, setLogoutOpen] = useState(false);
  const navigate = useNavigate();
  const onSupport = useLocation().pathname.startsWith("/mr/support");

  return (
    <div className="min-h-screen bg-[#F0F7FF] font-body text-foreground md:flex">
      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r border-[#E2E8F0] bg-white p-4 md:flex">
        <div className="px-2 pb-6 pt-2"><Brand /></div>

        <nav aria-label="MR dashboard" className="flex flex-col gap-1">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-[10px] px-3 py-3 text-sm font-medium transition-colors",
                  isActive ? "bg-[#E8F1FC] text-[#1565C0]" : "text-slate-700 hover:bg-slate-50",
                )
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto flex items-center gap-3 border-t border-[#E2E8F0] pt-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E0F7FA] text-sm font-bold text-[#00626F]" aria-hidden="true">
            {initialsOf(profile?.full_name ?? "")}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-[#0D1B6E]">{profile?.full_name ?? ""}</div>
            <div className="truncate text-xs text-slate-600">{place}</div>
          </div>
          <button
            type="button"
            onClick={() => setLogoutOpen(true)}
            aria-label="Log out"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#E2E8F0] bg-white px-4 md:hidden">
          <Brand />
        </header>

        <main className="mx-auto max-w-[1200px] p-4 pb-24 md:p-8 md:pb-8">
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="MR dashboard"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-[#E2E8F0] bg-white md:hidden"
      >
        {MOBILE_TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium",
                isActive ? "text-[#1565C0]" : "text-slate-600",
              )
            }
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            <span className="whitespace-nowrap">{label}</span>
          </NavLink>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              onSupport ? "text-[#1565C0]" : "text-slate-600",
            )}
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            More
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="min-w-[180px]">
            <DropdownMenuItem onSelect={() => navigate("/mr/support")} className="gap-2 py-2.5">
              <LifeBuoy className="h-4 w-4" aria-hidden="true" /> Contact Support
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setLogoutOpen(true)} className="gap-2 py-2.5 text-destructive focus:text-destructive">
              <LogOut className="h-4 w-4" aria-hidden="true" /> Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>

      <MrLogoutDialog open={logoutOpen} onOpenChange={setLogoutOpen} />
    </div>
  );
};

export default MrLayout;
