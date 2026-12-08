import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  ChevronRight, Home, IndianRupee, Layers, LayoutDashboard, LifeBuoy, LogOut, MoreHorizontal, PanelLeft,
  Stethoscope, UserRound,
} from "lucide-react";
import doctyliaLogo from "@/assets/doctylia-logo-mr.webp";
import MrLogoutDialog from "@/components/mr/MrLogoutDialog";
import ThemeToggle from "@/components/ThemeToggle";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMrProfile } from "@/hooks/useMrProfile";
import { usePanelTheme } from "@/hooks/usePanelTheme";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/mr", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/mr/doctors", label: "My Doctors", icon: Stethoscope, end: false },
  { to: "/mr/money", label: "Money", icon: IndianRupee, end: false },
  { to: "/mr/plans", label: "Plans", icon: Layers, end: false },
  { to: "/mr/profile", label: "Profile", icon: UserRound, end: false },
  { to: "/mr/support", label: "Contact Support", icon: LifeBuoy, end: false },
] as const;

// The phone bar keeps the five main tabs; Support and Log out live under "More" so six tabs never crowd it.
const MOBILE_TABS = TABS.slice(0, 5);

// Breadcrumb titles, matched by path prefix (so /mr/doctors/:id is still "My Doctors").
const TITLES: Array<[string, string]> = [
  ["/mr/doctors", "My Doctors"],
  ["/mr/money", "Money"],
  ["/mr/plans", "Plans"],
  ["/mr/profile", "Profile"],
  ["/mr/support", "Support"],
];
const titleFor = (path: string) => (path === "/mr" ? "Dashboard" : TITLES.find(([p]) => path.startsWith(p))?.[1] ?? "Dashboard");

const COLLAPSE_KEY = "doctylia-mr-sidebar-collapsed";

const initialsOf = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");

// Logo + lime MR pill. The logo keeps its own proportions (fixed height, auto width). The lime pill is a brand fill
// with navy text in both themes.
const Brand = ({ compact = false }: { compact?: boolean }) => (
  <div className="flex items-center gap-2">
    {!compact && <img src={doctyliaLogo} alt="Doctylia" className="h-9 w-auto" />}
    <span className="rounded-full bg-[#C6E234] px-2 py-0.5 text-[11px] font-bold text-[#0D1B6E]">MR</span>
  </div>
);

// Avatar (+ name and "MR · code" when there is room), a plain link to the profile page like the doctor header.
const ProfileLink = ({ name, code, showText }: { name: string; code: string | null | undefined; showText: boolean }) => (
  <Link
    to="/mr/profile"
    aria-label="Your profile"
    className="flex items-center gap-2 rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E0F7FA] text-xs font-bold text-[#00626F] dark:bg-cyan-500/20 dark:text-cyan-300"
      aria-hidden="true"
    >
      {initialsOf(name) || "MR"}
    </span>
    {showText && (
      <span className="min-w-0 text-left">
        <span className="block max-w-[180px] truncate text-xs font-medium leading-tight text-foreground">{name || "MR"}</span>
        <span className="block text-[10px] leading-tight text-muted-foreground">MR{code ? ` · ${code}` : ""}</span>
      </span>
    )}
  </Link>
);

// White sidebar (collapsible) and a top bar on desktop; a slim top bar plus bottom tab bar on mobile.
const MrLayout = () => {
  const { profile } = useMrProfile();
  const { mode, setTheme } = usePanelTheme("doctylia-mr-theme", "light");
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return window.localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
  });
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const title = titleFor(pathname);
  const onSupport = pathname.startsWith("/mr/support");
  const name = profile?.full_name ?? "";

  useEffect(() => {
    try { window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch { /* storage unavailable */ }
  }, [collapsed]);

  return (
    <div className="min-h-screen bg-[#F0F7FF] font-body text-foreground dark:bg-background md:flex">
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-[#E2E8F0] bg-white p-4 transition-[width] duration-200 dark:border-border dark:bg-card md:flex",
          collapsed ? "w-[72px] items-center" : "w-[232px]",
        )}
      >
        <div className={cn("pb-6 pt-2", collapsed ? "" : "px-2")}><Brand compact={collapsed} /></div>

        <nav aria-label="MR dashboard" className="flex w-full flex-col gap-1">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-[10px] px-3 py-3 text-sm font-medium transition-colors",
                  collapsed && "justify-center",
                  isActive
                    ? "bg-[#E8F1FC] text-[#1565C0] dark:bg-accent dark:text-royal"
                    : "text-slate-700 hover:bg-slate-50 dark:text-muted-foreground dark:hover:bg-muted",
                )
              }
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className={collapsed ? "sr-only" : undefined}>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto w-full border-t border-[#E2E8F0] pt-3 dark:border-border">
          <button
            type="button"
            onClick={() => setLogoutOpen(true)}
            title={collapsed ? "Log out" : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground dark:hover:bg-muted",
              collapsed && "justify-center",
            )}
          >
            <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className={collapsed ? "sr-only" : undefined}>Log out</span>
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Desktop top bar, like the doctor panel */}
        <header className="sticky top-0 z-30 hidden h-14 items-center justify-between border-b border-[#E2E8F0] bg-white px-6 dark:border-border dark:bg-card md:flex">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-pressed={collapsed}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PanelLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="h-5 w-px bg-border" />
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm">
              <Link
                to="/mr"
                aria-label="Dashboard"
                className="-m-2 rounded-md p-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Home className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <ChevronRight className="h-3 w-3 text-muted-foreground/50" aria-hidden="true" />
              <span className="font-semibold text-foreground">{title}</span>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle mode={mode} onChange={setTheme} />
            <ProfileLink name={name} code={profile?.mr_code} showText />
          </div>
        </header>

        {/* Mobile top bar: logo, theme toggle, avatar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#E2E8F0] bg-white px-4 dark:border-border dark:bg-card md:hidden">
          <Brand />
          <div className="flex items-center gap-2">
            <ThemeToggle mode={mode} onChange={setTheme} className="max-md:h-10 max-md:w-10" />
            <ProfileLink name={name} code={profile?.mr_code} showText={false} />
          </div>
        </header>

        <main className="mx-auto max-w-[1200px] p-4 pb-24 md:p-8 md:pb-8">
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="MR dashboard"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-[#E2E8F0] bg-white dark:border-border dark:bg-card md:hidden"
      >
        {MOBILE_TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium",
                isActive ? "text-[#1565C0] dark:text-royal" : "text-slate-600 dark:text-muted-foreground",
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
              onSupport ? "text-[#1565C0] dark:text-royal" : "text-slate-600 dark:text-muted-foreground",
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
