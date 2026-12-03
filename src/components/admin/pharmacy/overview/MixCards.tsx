import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  fetchSalesByPayment, fetchTopItems, defaultRange, itemLabel, paymentLabel, sharePercent,
  type PaymentRow, type TopItemRow,
} from "@/lib/pharmacy/reports";
import { fmtRupeesShort } from "../reports/reportFormat";

function useLoad<T>(doctorId: string, load: (id: string) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    load(doctorId).then((d) => { if (!cancelled) setData(d); }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId]);
  return { data, failed };
}

const Empty = ({ text }: { text: string }) => <p className="text-sm text-muted-foreground py-6 text-center">{text}</p>;

export const TopSellersCard = ({ doctorId }: { doctorId: string }) => {
  const { data, failed } = useLoad<TopItemRow[]>(doctorId, (id) => fetchTopItems(id, defaultRange("last30"), "revenue", 5));
  const max = Math.max(...(data ?? []).map((r) => r.revenue), 1);
  return (
    <Card data-testid="pharmacy-top-sellers" className="h-full">
      <CardHeader className="pb-2"><CardTitle className="text-base">Top sellers</CardTitle><p className="text-xs text-muted-foreground">By revenue, last 30 days</p></CardHeader>
      <CardContent>
        {failed ? <Empty text="Could not be loaded." /> : !data ? <div className="h-32 rounded-md bg-muted/50 animate-pulse" /> : data.length === 0 ? <Empty text="No sales yet." /> : (
          <ol className="space-y-3">
            {data.map((r, i) => (
              <li key={r.item_id}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate"><span className="text-muted-foreground tabular-nums mr-1.5">{i + 1}.</span>{itemLabel(r.name, r.strength)}</span>
                  <span className="font-medium tabular-nums shrink-0">{fmtRupeesShort(r.revenue)}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden>
                  <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(3, (r.revenue / max) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
};

const SHADES = ["bg-primary", "bg-teal", "bg-spark", "bg-warning", "bg-muted-foreground"];

export const PaymentMixCard = ({ doctorId }: { doctorId: string }) => {
  const { data, failed } = useLoad<PaymentRow[]>(doctorId, (id) => fetchSalesByPayment(id, defaultRange("last30")));
  const rows = (data ?? []).filter((r) => r.net_sales > 0).sort((a, b) => b.net_sales - a.net_sales);
  const total = rows.reduce((a, r) => a + r.net_sales, 0);
  return (
    <Card data-testid="pharmacy-payment-mix" className="h-full">
      <CardHeader className="pb-2"><CardTitle className="text-base">How customers pay</CardTitle><p className="text-xs text-muted-foreground">Net sales, last 30 days</p></CardHeader>
      <CardContent>
        {failed ? <Empty text="Could not be loaded." /> : !data ? <div className="h-32 rounded-md bg-muted/50 animate-pulse" /> : total === 0 ? <Empty text="No sales yet." /> : (
          <>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img"
              aria-label={rows.map((r) => `${paymentLabel(r.payment_method)} ${sharePercent(r.net_sales, total)}%`).join(", ")}>
              {rows.map((r, i) => <div key={r.payment_method} className={SHADES[i % SHADES.length]} style={{ width: `${(r.net_sales / total) * 100}%` }} />)}
            </div>
            <ul className="mt-4 space-y-2">
              {rows.map((r, i) => (
                <li key={r.payment_method} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${SHADES[i % SHADES.length]}`} />{paymentLabel(r.payment_method)}</span>
                  <span className="tabular-nums"><span className="font-medium">{fmtRupeesShort(r.net_sales)}</span> <span className="text-muted-foreground">· {sharePercent(r.net_sales, total)}%</span></span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
};
