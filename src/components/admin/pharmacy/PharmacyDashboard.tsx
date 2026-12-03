import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { visiblePharmacySections } from "@/lib/pharmacy/sections";
import { expiryStatus, fetchBatches, fetchReorderAlerts, istDateString } from "@/lib/pharmacy/inventory";
import { fetchReportOverview, type OverviewRow } from "@/lib/pharmacy/reports";
import { fmtRupeesShort } from "./reports/reportFormat";
import { DispensingModePrompt } from "./compliance/DispensingModeCard";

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
    // The numbers are a convenience: if they fail to load the tiles still work.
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

  return (
    <div className="p-4 md:p-6 space-y-4">
      <h1 className="font-heading font-bold text-xl text-primary">Pharmacy</h1>
      {doctorId && <DispensingModePrompt doctorId={doctorId} isOwner={!isStaff} />}

      {headline && (
        <div className="grid grid-cols-3 gap-3" data-testid="pharmacy-headline">
          <Card><CardContent className="p-4">
            <p className="text-2xl font-bold">{headline.lowStock}</p><p className="text-xs text-muted-foreground">Items to reorder</p>
          </CardContent></Card>
          <Card><CardContent className="p-4">
            <p className="text-2xl font-bold">{headline.expiringSoon}</p><p className="text-xs text-muted-foreground">Batches expiring in 90 days</p>
          </CardContent></Card>
          <Card><CardContent className="p-4">
            <p className="text-2xl font-bold">{headline.expired}</p><p className="text-xs text-muted-foreground">Expired batches with stock</p>
          </CardContent></Card>
        </div>
      )}

      {overview && (
        <div className="grid grid-cols-3 gap-3" data-testid="pharmacy-sales-overview" aria-label="Sales overview, GST included">
          {([
            ["Today", overview.today_sales, overview.today_bills],
            ["Last 7 days", overview.last7_sales, overview.last7_bills],
            ["This month", overview.month_sales, overview.month_bills],
          ] as const).map(([label, sales, bills]) => (
            <Card key={label}><CardContent className="p-4">
              <p className="text-2xl font-bold tabular-nums">{fmtRupeesShort(sales)}</p>
              <p className="text-xs text-muted-foreground">{label} sales, {bills} bill{bills === 1 ? "" : "s"}</p>
            </CardContent></Card>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {sections.map((s) => (
          <Link key={s.key} to={s.path} className="block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="h-full transition-colors hover:bg-muted/50">
              <CardHeader className="pb-1"><CardTitle className="text-base">{s.label}</CardTitle></CardHeader>
              <CardContent><p className="text-sm text-muted-foreground">{s.description}</p></CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
};

export default PharmacyDashboard;
