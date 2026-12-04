import { ReactNode, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Wrench } from "lucide-react";

// The maintenance flag is read AFTER first paint through a lazily loaded module (see maintenanceWatcher.ts),
// so the database client is not on every page's critical path. Until it answers (or if it fails) the site is
// shown, exactly as before; the children stay in the same place in the tree, so nothing remounts.
const MaintenanceGate = ({ children }: { children: ReactNode }) => {
  const [maintenance, setMaintenance] = useState(false);
  const location = useLocation();
  const isSuperAdmin = location.pathname.startsWith("/superadmin");
  const isAuth = location.pathname.startsWith("/auth");

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      void import("@/lib/maintenanceWatcher")
        .then((m) => {
          if (!cancelled) stop = m.watchMaintenance(setMaintenance);
        })
        .catch(() => undefined);
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop?.();
    };
  }, []);

  if (!maintenance || isSuperAdmin || isAuth) return <>{children}</>;

  return (
    <div className="min-h-screen flex items-center justify-center bg-secondary p-6">
      <div className="max-w-md text-center bg-card border rounded-2xl p-8 shadow-lg">
        <div className="w-14 h-14 rounded-xl bg-royal/10 flex items-center justify-center mx-auto mb-4">
          <Wrench className="h-7 w-7 text-royal" />
        </div>
        <h1 className="font-heading font-bold text-2xl text-primary mb-2">We'll be right back</h1>
        <p className="text-muted-foreground">Doctylia is undergoing scheduled maintenance. Please check back shortly.</p>
      </div>
    </div>
  );
};

export default MaintenanceGate;
