import { useEffect, useState } from "react";
import { Check, Copy, Gift, Loader2, MessageCircle, QrCode } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MrCommissionRates } from "@/hooks/useMrEarnings";
import { useMrReferral } from "@/hooks/useMrReferral";
import { useMrRates } from "@/hooks/useMrRates";
import { mrTermsLine } from "@/lib/mrDiscountApi";
import { cn } from "@/lib/utils";

// Same look as the doctor referral page (components/admin/ReferralPage.tsx): copied classes, no shared code, so that
// page stays untouched.

const months = (from: number, to: number) => (from === to ? `Month ${from}` : `Months ${from}–${to}`);

/** Built only from the rates passed in (never from literals); null while no rates source exists. */
export function commissionLine(rates: MrCommissionRates | null): string {
  if (!rates) return "Commission details will appear in the Money tab.";
  const parts = [`${months(1, rates.tier1Cycles)}: ${rates.tier1Percent}%`];
  if (rates.maxCycles > rates.tier1Cycles) {
    parts.push(`${months(rates.tier1Cycles + 1, rates.maxCycles)}: ${rates.tier2Percent}%`);
  }
  return `${parts.join(" · ")} of each paid month`;
}

export const whatsAppMessage = (link: string, code: string) =>
  `Dr., try Doctylia free for 7 days. Sign up with my link: ${link} (or use my code ${code} during onboarding).`;

const QrDialog = ({ link, open, onOpenChange }: { link: string; open: boolean; onOpenChange: (o: boolean) => void }) => {
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // Lazy: the QR library is only needed when the dialog is opened.
    import("qrcode")
      .then((m) => m.default.toDataURL(link, { margin: 1, width: 320, color: { dark: "#0D1B6E", light: "#FFFFFF" } }))
      .then((url) => { if (!cancelled) setQr(url); })
      .catch(() => { if (!cancelled) setQr(null); });
    return () => { cancelled = true; };
  }, [open, link]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Your referral QR code</DialogTitle>
          <DialogDescription>Doctors can scan this to open your sign-up link.</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center py-2">
          {qr ? (
            <img src={qr} alt="QR code for your referral link" width={256} height={256} className="h-64 w-64 rounded-lg border border-border" />
          ) : (
            <div className="flex h-64 w-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-royal" /></div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

/** The MR's two referral cards: "Your referral code" and "How it works". Used on Home and Profile. */
const MrReferralCards = ({ stacked = false }: { stacked?: boolean }) => {
  const { code, link, loading } = useMrReferral();
  const { rates, discount } = useMrRates();
  const terms = mrTermsLine(rates, discount);
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const ready = Boolean(code && link);

  const copy = async () => {
    if (!link) return;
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
    <div className={cn("grid gap-4", !stacked && "lg:grid-cols-2")}>
      <Card aria-busy={loading || undefined}>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base"><Gift className="h-4 w-4 text-royal" /> Your referral code</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {ready && code && link ? (
            <>
              <p className="font-mono text-2xl font-bold tracking-widest text-navy dark:text-foreground" data-testid="mr-referral-code">{code}</p>
              <p className="break-all rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{link}</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button onClick={copy} variant="outline" className="gap-2">
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "Copied" : "Copy link"}
                </Button>
                <Button asChild className="gap-2 bg-royal dark:bg-primary text-white hover:bg-royal/90 dark:hover:bg-primary/90">
                  <a href={`https://wa.me/?text=${encodeURIComponent(whatsAppMessage(link, code))}`} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="h-4 w-4" /> Share on WhatsApp
                  </a>
                </Button>
                <Button type="button" variant="outline" size="sm" className="gap-2 self-start sm:self-center" onClick={() => setQrOpen(true)}>
                  <QrCode className="h-4 w-4" /> Show QR
                </Button>
              </div>
              <QrDialog link={link} open={qrOpen} onOpenChange={setQrOpen} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{loading ? "Loading…" : "Your referral code will appear here soon."}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">How it works</CardTitle></CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Share your link or code with a doctor who isn't on Doctylia yet.</li>
            <li>They sign up with your link, or enter your code during onboarding.</li>
            <li>You earn a commission when they subscribe to a paid plan.</li>
          </ol>
          {/* One line only: the terms line already carries the discount and both commission rates. */}
          {terms ? (
            <p className="mt-2 text-xs font-medium text-navy dark:text-foreground">{terms}</p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">{commissionLine(rates)}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default MrReferralCards;
