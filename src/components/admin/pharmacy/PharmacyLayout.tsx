import { NavLink, Outlet } from "react-router-dom";
import { useProfile } from "@/hooks/useProfile";
import { visiblePharmacySections } from "@/lib/pharmacy/sections";
import { cn } from "@/lib/utils";

// Shared frame for every /admin/pharmacy/* page: a scrollable tab strip so the pages (including
// Batch recall) are reachable without typing a URL. The route gates stay on the individual pages.
const PharmacyLayout = () => {
  const { can } = useProfile();
  const sections = visiblePharmacySections(can);

  return (
    <div>
      <nav aria-label="Pharmacy sections" className="border-b bg-background px-4 md:px-6">
        <ul className="flex gap-1 overflow-x-auto py-2">
          <li>
            <NavLink
              to="/admin/pharmacy"
              end
              className={({ isActive }) =>
                cn("block whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium",
                  isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
            >
              Overview
            </NavLink>
          </li>
          {sections.map((s) => (
            <li key={s.key}>
              <NavLink
                to={s.path}
                className={({ isActive }) =>
                  cn("block whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium",
                    isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
              >
                {s.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </div>
  );
};

export default PharmacyLayout;
