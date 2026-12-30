import { useEffect, useState, type ReactNode } from "react";
import { toast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Copy } from "lucide-react";
import { fetchMrDetail, type MrDetail } from "@/lib/mrAdminApi";
import { formatIstDate } from "@/lib/istDate";

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const statusView = (s: string): { label: string; cls: string } => {
  switch (s) {
    case "approved": return { label: "Active", cls: "bg-success/15 text-success" };
    case "suspended": return { label: "Suspended", cls: "bg-muted text-muted-foreground" };
    case "pending": return { label: "Pending", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
    case "rejected": return { label: "Rejected", cls: "bg-destructive/15 text-destructive" };
    default: return { label: s, cls: "" };
  }
};

const yesNo = (v: boolean) => (
  <Badge className={`border-0 hover:bg-transparent ${v ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>{v ? "Yes" : "No"}</Badge>
);

const Item = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-0.5 break-words text-sm font-medium">{children}</dd>
  </div>
);

const Tile = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-md border bg-secondary/40 p-3">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className="text-lg font-bold tabular-nums">{value}</div>
  </div>
);

// The full "MR details" card with totals. `actions` holds the buttons (Regenerate / Delete) the page decides on.
const MrDetailCard = ({ mrId, refreshKey, actions }: { mrId: string; refreshKey?: number; actions?: ReactNode }) => {
  const [d, setD] = useState<MrDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetchMrDetail(mrId);
        if (cancelled) return;
        setD(r);
        setError(r ? null : "MR not found");
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [mrId, refreshKey]);

  if (error) return <Card><CardContent className="p-4 text-sm text-destructive">{error}</CardContent></Card>;
  if (!d) return <Card><CardContent className="p-4 text-sm text-muted-foreground">Loading…</CardContent></Card>;

  const st = statusView(d.status);
  const copy = async () => {
    if (!d.mrCode) return;
    try {
      await navigator.clipboard.writeText(d.mrCode);
      toast({ title: "MR code copied" });
    } catch {
      toast({ title: "Couldn't copy", description: d.mrCode, variant: "destructive" });
    }
  };

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-heading text-lg font-bold">{d.fullName}</h2>
            <Badge className={`border-0 hover:bg-transparent ${st.cls}`}>{st.label}</Badge>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-3 lg:grid-cols-4">
          <Item label="Phone">{d.phone}</Item>
          <Item label="MR code">
            <span className="inline-flex items-center gap-1">
              <span className="font-mono">{d.mrCode ?? "—"}</span>
              {d.mrCode && (
                <Button type="button" size="icon" variant="ghost" className="h-6 w-6" onClick={copy} aria-label="Copy MR code">
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              )}
            </span>
          </Item>
          <Item label="State">{d.state || "—"}</Item>
          <Item label="City">{d.city || "—"}</Item>
          <Item label="Company">{d.company || "—"}</Item>
          <Item label="Joined">{formatIstDate(d.createdAt)}</Item>
          <Item label="Onboarding completed">{yesNo(d.onboardingCompleted)}</Item>
          <Item label="Payout verified">{yesNo(d.payoutVerified)}</Item>
          <Item label="Last login">
            {d.lastSignInAt
              ? `${formatIstDate(d.lastSignInAt)}, ${new Date(d.lastSignInAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}`
              : "Never"}
          </Item>
          {d.email && <Item label="Email">{d.email}</Item>}
        </dl>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Tile label="Doctors linked" value={d.doctorsLinked.toLocaleString("en-IN")} />
          <Tile label="Paid doctors" value={d.paidDoctors.toLocaleString("en-IN")} />
          <Tile label="Earned (lifetime)" value={inr(d.earned)} />
          <Tile label="Pending" value={inr(d.pending)} />
          <Tile label="Paid out" value={inr(d.paidOut)} />
        </div>
      </CardContent>
    </Card>
  );
};

export default MrDetailCard;
