import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Gift, Loader2, MessageCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getMyReferralCode, getMyReferrals } from "@/lib/referralsDiscounts/api";
import { referralLink, referralWhatsAppUrl } from "@/lib/referralsDiscounts/capture";
import { REFERRAL_STATUS_LABEL, REWARD_STATUS_LABEL } from "@/lib/referralsDiscounts/labels";
import { formatIstDate } from "@/lib/istDate";

const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`;

const ReferralPage = ({ embedded = false }: { embedded?: boolean }) => {
  const [copied, setCopied] = useState(false);
  const info = useQuery({ queryKey: ["my-referrals"], queryFn: getMyReferrals, retry: false });
  const code = useQuery({ queryKey: ["my-referral-code"], queryFn: getMyReferralCode, retry: false });

  if (info.isLoading || code.isLoading) {
    return <div className="flex items-center justify-center py-24"><Loader2 className="h-7 w-7 animate-spin text-royal" /></div>;
  }
  if (info.isError || !info.data) {
    return <p className="py-12 text-center text-sm text-muted-foreground">Couldn't load your referrals. Please try again shortly.</p>;
  }

  const data = info.data;
  const link = code.data ? referralLink(window.location.origin, code.data) : "";
  const referrals = data.referrals ?? [];
  const allRewards = data.rewards ?? [];
  const rewards = allRewards.filter((r) => r.kind !== "referee");
  const welcome = allRewards.find((r) => r.kind === "referee") ?? null;
  const welcomeLive = !!welcome && welcome.status === "available" && new Date(welcome.expires_at).getTime() > Date.now();
  const qualified = referrals.filter((r) => r.status === "qualified").length;
  const pending = referrals.filter((r) => r.status === "pending").length;
  const available = rewards.filter((r) => r.status === "available" && new Date(r.expires_at).getTime() > Date.now()).length;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success("Link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Please select the link and copy it.");
    }
  };

  return (
    <div className={embedded ? "space-y-4" : "mx-auto max-w-3xl space-y-4"}>
      <div>
        {embedded
          ? <h2 className="font-heading text-lg font-bold text-navy">Refer &amp; Earn</h2>
          : <h1 className="font-heading text-xl font-bold text-navy sm:text-2xl">Refer &amp; Earn</h1>}
        <p className="text-sm text-muted-foreground">Invite other doctors to Doctylia. {data.referee_percent > 0 ? `They get ${pct(data.referee_percent)} off their first plan payment, and you` : "You"} get {pct(data.reward_percent)} off your next plan payment for each one who subscribes.</p>
      </div>

      {!data.enabled && (
        <div role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
          The referral programme isn't running right now. Your code and any rewards you have are kept.
        </div>
      )}

      {welcome && (
        <div role="status" className={`rounded-lg border p-3 text-sm ${welcomeLive ? "border-success/40 bg-success/10" : "border-border bg-muted/40 text-muted-foreground"}`} data-testid="welcome-discount">
          {welcomeLive
            ? `You were invited by another doctor: ${pct(welcome.percent)} off your first plan payment, applied automatically at checkout (valid until ${formatIstDate(welcome.expires_at)}).`
            : welcome.status === "used" || welcome.status === "reserved" || welcome.status === "settled"
              ? `Your ${pct(welcome.percent)} welcome discount was used on your first plan payment.`
              : `Your ${pct(welcome.percent)} welcome discount is no longer available.`}
        </div>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Gift className="h-4 w-4 text-royal" /> Your referral code</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {code.data ? (
            <>
              <p className="font-mono text-2xl font-bold tracking-widest text-navy" data-testid="referral-code">{code.data}</p>
              <p className="break-all rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{link}</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button onClick={copy} variant="outline" className="gap-2">
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "Copied" : "Copy link"}
                </Button>
                <Button asChild className="gap-2 bg-royal text-white hover:bg-royal/90">
                  <a href={referralWhatsAppUrl(link)} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" /> Share on WhatsApp</a>
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Your code isn't available right now. Please try again shortly.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">How it works</CardTitle></CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Share your link with a doctor who isn't on Doctylia yet.</li>
            <li>They sign up with it{data.referee_percent > 0 ? ` and get ${pct(data.referee_percent)} off their first plan payment` : ""}, then subscribe to a paid plan.</li>
            <li>You get {pct(data.reward_percent)} off your next plan payment, applied automatically at checkout.</li>
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">
            Up to {data.max_per_year} rewards a year. A reward expires {data.expiry_days} days after you earn it. Only one discount applies to each payment: the biggest one.
          </p>
        </CardContent>
      </Card>

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {[{ label: "Referred", value: referrals.length }, { label: "Rewards earned", value: qualified }, { label: "Rewards available", value: available }].map((s) => (
          <Card key={s.label}><CardContent className="p-3 text-center sm:p-4">
            <p className="text-xl font-bold text-navy sm:text-2xl">{s.value}</p>
            <p className="text-[11px] text-muted-foreground sm:text-xs">{s.label}</p>
          </CardContent></Card>
        ))}
      </div>
      {pending > 0 && <p className="text-xs text-muted-foreground">{pending} referral{pending === 1 ? " is" : "s are"} waiting for a first payment.</p>}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Your referrals</CardTitle></CardHeader>
        <CardContent>
          {referrals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No referrals yet. Share your link to get started.</p>
          ) : (
            <ul className="divide-y divide-border">
              {referrals.map((r, i) => (
                <li key={`${r.created_at}-${i}`} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{r.name}</p>
                    <p className="text-xs text-muted-foreground">Joined {formatIstDate(r.created_at)}</p>
                  </div>
                  <Badge variant={r.status === "qualified" ? "default" : "secondary"} className="shrink-0 text-[11px]">{REFERRAL_STATUS_LABEL[r.status] ?? r.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Your rewards</CardTitle></CardHeader>
        <CardContent>
          {rewards.length === 0 ? (
            <p className="text-sm text-muted-foreground">No rewards yet. One appears here when a doctor you referred subscribes.</p>
          ) : (
            <ul className="divide-y divide-border">
              {rewards.map((w) => {
                const expired = w.status === "available" && new Date(w.expires_at).getTime() <= Date.now();
                return (
                  <li key={w.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <div>
                      <p className="font-medium text-foreground">{pct(w.percent)} off your next plan payment</p>
                      <p className="text-xs text-muted-foreground">
                        {w.status === "available" && !expired ? `Expires ${formatIstDate(w.expires_at)}` : `Earned ${formatIstDate(w.created_at)}`}
                      </p>
                    </div>
                    <Badge variant={w.status === "available" && !expired ? "default" : "secondary"} className="shrink-0 text-[11px]">
                      {expired ? "Expired" : REWARD_STATUS_LABEL[w.status] ?? w.status}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default ReferralPage;
