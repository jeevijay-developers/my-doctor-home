import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CalendarClock, PackageSearch, Plus, ShoppingCart, Truck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { visiblePharmacySections } from "@/lib/pharmacy/sections";
import { expiryStatus, fetchBatches, fetchReorderAlerts, istDateString } from "@/lib/pharmacy/inventory";
import { fetchReportOverview, type OverviewRow } from "@/lib/pharmacy/reports";
import { fmtRupeesShort } from "./reports/reportFormat";
import { DispensingModePrompt } from "./compliance/DispensingModeCard";
import TrendCard from "./overview/TrendCard";
import { PaymentMixCard, TopSellersCard } from "./overview/MixCards";

interface Headline { lowStock: number; expiringSoon: number; expired: number }

const PharmacyDashboard = () => {
  const { profile, can, isStaff } = useProfile();
  const { visible, loading } = usePharmacyAccess();
  const doctorId = profile?.id as string | undefined;
  const [headline, setHeadline] = useState<Headline | null>(null);
  const canView = can("pharmacy.view");
  const [overview, setOverview] = useState<OverviewRow | null>(null);

  useEffect(() => {
    if (!visible || !doctorId || !canView) return;
    let cancelled = false;
    // Sales numbers are a convenience too: any failure just hides the cards.
    fetchReportOverview(doctorId)
      .then((o) => { if (!cancelled) setOverview(o); })
      .catch(() => { if (!cancelled) setOverview(null); });
    return () => { cancelled = true; };
  }, [visible, doctorId, canView]);

  useEffect(() => {
    if (!visible || !doctorId || !canView) return;
    let cancelled = false;
    // The numbers are a convenience: if they fail to load the page still works.
    Promise.all([fetchReorderAlerts(doctorId), fetchBatches(doctorId)])
      .then(([alerts, batches]) => {
        if (cancelled) return;
        const today = istDateString();
        const live = batches.filter((b) => b.stock_qty > 0);
        const statusOf = (b: (typeof live)[number]) => expiryStatus(b.expiry_date, today);
        setHeadline({
          lowStock: alerts.length,
          expired: live.filter((b) => statusOf(b) === "expired").length,
          expiringSoon: live.filter((b) => ["critical", "warning"].includes(statusOf(b))).length,
        });
      })
      .catch(() => { if (!cancelled) setHeadline(null); });
    return () => { cancelled = true; };
  }, [visible, doctorId, canView]);

  if (loading) return null;
  if (!visible) {
    return <div className="p-6"><p className="text-sm text-muted-foreground">Pharmacy is not available for this account.</p></div>;
  }
  const sections = visiblePharmacySections(can);
  const canSell = can("pharmacy.dispense");
  const canReceive = can("pharmacy.purchase") || can("pharmacy.manage");

  const attention = headline && [
    { label: "Items to reorder", n: headline.lowStock, to: "/admin/pharmacy/inventory?tab=reorder", icon: PackageSearch, tone: "text-warning" },
    { label: "Batches expiring in 90 days", n: headline.expiringSoon, to: "/admin/pharmacy/inventory?tab=batches", icon: CalendarClock, tone: "text-warning" },
    { label: "Expired batches with stock", n: headline.expired, to: "/admin/pharmacy/inventory?tab=batches", icon: AlertTriangle, tone: "text-destructive" },
  ];
  const allClear = !!headline && headline.lowStock + headline.expiringSoon + headline.expired === 0;

  return (
    <div className="p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading font-bold text-xl text-primary">Pharmacy</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Sales, stock and what needs your attention today.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canSell && <Button asChild size="sm"><Link to="/admin/pharmacy/sales"><Plus className="h-4 w-4 mr-1" />New sale</Link></Button>}
          {canReceive && <Button asChild size="sm" variant="outline"><Link to="/admin/pharmacy/purchase-orders"><Truck className="h-4 w-4 mr-1" />Receive stock</Link></Button>}
        </div>
      </div>

      {doctorId && <DispensingModePrompt doctorId={doctorId} isOwner={!isStaff} />}

      {overview && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" data-testid="pharmacy-sales-overview" aria-label="Sales overview, GST included">
          {([
            ["Today", overview.today_sales, overview.today_bills, true],
            ["Last 7 days", overview.last7_sales, overview.last7_bills, false],
            ["This month", overview.month_sales, overview.month_bills, false],
          ] as const).map(([label, sales, bills, lead]) => (
            <Card key={label} className={lead ? "border-primary/40 bg-primary/5" : undefined}>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5"><ShoppingCart className="h-3.5 w-3.5" aria-hidden />{label}</p>
                <p className="text-2xl font-bold tabular-nums mt-1">{fmtRupeesShort(sales)}</p>
                <p className="text-xs text-muted-foreground">{label} sales, {bills} bill{bills === 1 ? "" : "s"}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {doctorId && canView && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="lg:col-span-2"><TrendCard doctorId={doctorId} /></div>
          <Card data-testid="pharmacy-headline" className="h-full">
            <CardHeader className="pb-2"><CardTitle className="text-base">Needs attention</CardTitle></CardHeader>
            <CardContent>
              {!attention ? (
                <div className="h-32 rounded-md bg-muted/50 animate-pulse" aria-label="Loading stock alerts" />
              ) : (
                <>
                  <ul className="divide-y">
                    {attention.map(({ label, n, to, icon: Icon, tone }) => (
                      <li key={label}>
                        <Link to={to} className="flex items-center gap-3 py-3 rounded-md hover:bg-muted/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <Icon className={`h-5 w-5 shrink-0 ${n > 0 ? tone : "text-muted-foreground"}`} aria-hidden />
                          <span className="flex-1 min-w-0">
                            <span className={`block text-xl font-bold leading-none tabular-nums ${n > 0 ? "" : "text-muted-foreground"}`}>{n}</span>
                            <span className="block text-xs text-muted-foreground mt-1">{label}</span>
                          </span>
                          <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {allClear && <p className="text-xs text-success mt-2">Stock looks healthy. Nothing needs action.</p>}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {doctorId && canView && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <TopSellersCard doctorId={doctorId} />
          <PaymentMixCard doctorId={doctorId} />
        </div>
      )}

      <nav aria-label="Pharmacy shortcuts" className="flex flex-wrap gap-2 pt-1">
        {sections.map((s) => (
          <Link key={s.key} to={s.path} title={s.description}
            className="rounded-full border px-3 py-1.5 text-sm hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {s.label}
          </Link>
        ))}
      </nav>
    </div>
  );
};

export default PharmacyDashboard;
