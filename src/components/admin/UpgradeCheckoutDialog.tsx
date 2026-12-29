import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePlanAccess } from "@/hooks/usePlanAccess";
import { usePaymentMode } from "@/hooks/usePaymentMode";
import { toast } from "sonner";
import { edgeFunctionErrorMessage } from "@/lib/edgeFunctionError";
import { approveTestPayment } from "@/lib/testPayment";
import { isEasebuzzCheckout, openEasebuzzCheckout, verifyWithRetry } from "@/lib/payments/easebuzzCheckout";
import { paymentErrorInfo } from "@/lib/paymentErrors";
import { TIER_LABELS, TIER_PRICES, hasNoActivePlan, getTierFeatures, getDoctorTierPrice, DEFAULT_APPOINTMENT_CAP } from "@/lib/planFeatures";
import { usePlanPrices, planPricesToRecord } from "@/hooks/usePlanPrices";
import { applyCustomPlanToBullets, isCustomPlanActive } from "@/lib/customPlan";
import { annualPerMonth, annualSavings, type BillingPeriod } from "@/lib/planPrices";
import { useCustomPlan } from "@/hooks/useCustomPlan";
import { discountErrorMessage, getDiscountQuote, type DiscountQuote } from "@/lib/referralsDiscounts/api";
import { discountSourceLabel } from "@/lib/referralsDiscounts/labels";
import TestModeBadge from "@/components/shared/TestModeBadge";
import { formatDistanceToNow, parseISO } from "date-fns";

type Order = {
  order_id: string; amount: number; currency: string; payment_id: string;
  list_amount?: number | null; discount_amount?: number | null; discount_source?: string | null; campaign_name?: string | null;
  checkout?: unknown;
};
type CheckoutResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };

const UpgradeCheckoutDialog = ({
  targetTier,
  trigger,
}: {
  targetTier: "pro" | "premium";
  trigger: React.ReactNode;
}) => {
  const { profile } = useProfile();
  const { appointmentsCap, standardCap } = usePlanAccess();
  const { isTest, unavailable } = usePaymentMode();
  const [unavailableNow, setUnavailableNow] = useState(false);
  const paymentsUnavailable = unavailable || unavailableNow;
  const { proPrice, premiumPrice, proAnnualPrice, premiumAnnualPrice, loading: pricesLoading } = usePlanPrices();
  const livePrices = planPricesToRecord({ proPrice, premiumPrice });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState<BillingPeriod>("monthly");

  // Staff without profile access get a stub profile with no plan fields; never
  // guess "trial" for them (that made the dialog promise an instant upgrade).
  const fromStatus = profile?.plan_status ?? null;
  const noActivePlan = fromStatus !== null && hasNoActivePlan(fromStatus);
  // The amount comes from the server; this only guards a Pay button
  // showing the default price for a moment before the real one has loaded.
  const verifying = useRef(false);
  const toLabel = TIER_LABELS[targetTier];
  const { customPlan, loading: customPlanLoading } = useCustomPlan();
  // The same card content the Settings page shows, so a custom price is never next to the standard limit.
  const features = applyCustomPlanToBullets(
    getTierFeatures(targetTier, standardCap || appointmentsCap || DEFAULT_APPOINTMENT_CAP),
    customPlan,
    targetTier,
  ).filter((b) => b.kind !== "removed").map((b) => b.text);
  const planPrice = getDoctorTierPrice(targetTier, profile, livePrices, customPlan);
  // Annual is sold at the standard annual price only: a custom plan or a per-doctor custom price is monthly
  // (the server refuses annual in those cases too, with the same rule as getDoctorTierPrice).
  const currentTier = profile?.plan_tier || "pro";
  const hasManualPrice =
    profile?.custom_plan_price != null &&
    (currentTier === targetTier || ((currentTier === "free" || currentTier === "trial") && targetTier === "pro"));
  const hasCustomPrice = hasManualPrice || (isCustomPlanActive(customPlan) && customPlan.base_tier === targetTier);
  const annualAvailable = !hasCustomPrice;
  const annual = annualAvailable && period === "annual";
  const monthlyStandard = livePrices[targetTier] ?? 0;
  const annualStandard = targetTier === "premium" ? premiumAnnualPrice : proAnnualPrice;
  const saving = annualSavings(monthlyStandard, annualStandard);
  const price = annual ? annualStandard : planPrice;

  // Discounts: the server decides every price. This only previews it (get_discount_quote) and shows what
  // the order really cost. A custom plan or per-doctor price is negotiated and takes no discount or code.
  const [codeInput, setCodeInput] = useState("");
  const [appliedCode, setAppliedCode] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [quote, setQuote] = useState<DiscountQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [serverAmount, setServerAmount] = useState<number | null>(null);
  const discountsAllowed = !hasCustomPrice;
  const quoteReady = !pricesLoading && !customPlanLoading;

  useEffect(() => {
    setServerAmount(null);
    if (!open || !discountsAllowed || !quoteReady || !(price > 0)) { setQuote(null); return; }
    let cancelled = false;
    setQuoting(true);
    getDiscountQuote({ tier: targetTier, period: annual ? "annual" : "monthly", list: price, code: appliedCode })
      .then((q) => {
        if (cancelled) return;
        if (appliedCode && q.coupon_status && q.coupon_status !== "ok" && q.coupon_status !== "better_offer") {
          // The typed code does not work: say why, drop it, and the next pass shows the automatic offer (if any).
          setCouponError(discountErrorMessage(`COUPON_${q.coupon_status.toUpperCase()}`));
          setAppliedCode(null);
          return;
        }
        if (appliedCode) setCouponError(null);
        setQuote(q);
      })
      .catch(() => { if (!cancelled) setQuote(null); })
      .finally(() => { if (!cancelled) setQuoting(false); });
    return () => { cancelled = true; };
  }, [open, discountsAllowed, quoteReady, price, targetTier, annual, appliedCode]);

  const hasDiscount = !!quote && quote.source !== null && quote.amount_off > 0;
  const finalPrice = hasDiscount ? quote.final_amount : price;
  const shownPrice = serverAmount ?? finalPrice;
  const betterOffer = quote?.coupon_status === "better_offer" && !!appliedCode;
  const applyCode = () => {
    const c = codeInput.trim().toUpperCase();
    if (!c) return;
    setCouponError(null);
    setAppliedCode(c);
  };
  const removeCode = () => {
    setAppliedCode(null);
    setCodeInput("");
    setCouponError(null);
  };

  // Check if plan will be scheduled or activated immediately
  const planEnd = profile?.plan_end ? parseISO(profile.plan_end) : null;
  // Only a LIVE paid period schedules the new plan for later; an active plan
  // whose end already passed is applied immediately (server rule).
  const willBeScheduled = Boolean(fromStatus === "active" && planEnd && planEnd.getTime() > Date.now());
  const schedulingMessage = willBeScheduled && planEnd
    ? `Plan will activate in ${formatDistanceToNow(planEnd)} when your current plan expires.`
    : fromStatus === null
      ? "Your plan updates after payment."
      : "Your plan updates immediately after payment.";
  const checkoutReady = !pricesLoading && !customPlanLoading;

  const handleResult = async (o: Order, response: CheckoutResponse) => {
    // Only one verification may run at a time (a double click must not pay twice).
    if (verifying.current) return;
    verifying.current = true;
    const { data, error } = await verifyWithRetry(() =>
      supabase.functions.invoke("verify-plan-upgrade-payment", {
        body: {
          payment_id: o.payment_id,
          order_id: o.order_id,
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
        },
      }),
    );
    verifying.current = false;
    if (!error && data?.pending) {
      // Easebuzz is still processing: the plan is applied by the webhook (or on the next check).
      toast.info("Your payment is still being processed. Your plan will update as soon as it is confirmed.");
      setBusy(false);
      return;
    }
    if (error || !data?.ok) {
      const info = await paymentErrorInfo(error, "Payment verification failed. Please contact support with your payment ID.");
      if (info.unavailable) setUnavailableNow(true);
      toast.error(info.message);
      setBusy(false);
      return;
    }

    if (data?.scheduled) {
      const activationDate = data?.activation_date ? new Date(data.activation_date) : new Date();
      toast.success(`Your ${toLabel} plan is scheduled to activate on ${activationDate.toLocaleDateString()} when your current plan expires.`);
    } else {
      toast.success(`You're now on ${toLabel}!`);
    }

    setOpen(false);
    // useProfile() has no shared state across components — each caller
    // fetches its own independent copy, so refetching this dialog's own
    // profile wouldn't unlock the page it's rendered on top of (that page
    // has its own separate useProfile()/usePlanAccess() instances). A full
    // reload is this codebase's existing pattern for reflecting a plan-tier
    // change (see e2e/plan-gating.spec.ts's downgrade test, which reloads
    // rather than expecting live propagation). Brief delay so the success
    // toast is visible before the reload.
    setTimeout(() => window.location.reload(), willBeScheduled ? 2000 : 900);
  };

  // Easebuzz: order -> Easebuzz checkout -> verify. Test payments: order -> automatic approval -> verify.
  const startCheckout = async () => {
    if (busy || !checkoutReady || paymentsUnavailable) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("create-plan-upgrade-order", {
      // Monthly sends no billing_period (the server default), so an older order function still works.
      body: {
        target_tier: targetTier,
        ...(annual ? { billing_period: "annual" } : {}),
        ...(appliedCode && discountsAllowed ? { coupon_code: appliedCode } : {}),
        // Where Easebuzz sends the browser back if its checkout leaves this page.
        return_url: `${window.location.origin}${window.location.pathname}`,
      },
    });
    if (error || !data?.payment_id) {
      const info = await paymentErrorInfo(error, "Couldn't start checkout. Please try again shortly.");
      if (info.unavailable) setUnavailableNow(true);
      if (info.code?.startsWith("COUPON_")) {
        // The server refused the code: show why and let the doctor pay without it.
        setCouponError(discountErrorMessage(info.code));
        setAppliedCode(null);
      } else {
        toast.error(info.message);
      }
      setBusy(false);
      return;
    }
    const o: Order = data;
    // The server's price is the truth: the button and total switch to it (it can differ from the preview).
    const charged = Number(o.amount) / 100;
    if (Number.isFinite(charged) && charged > 0) setServerAmount(charged);
    if (isEasebuzzCheckout(o.checkout)) {
      // The dialog must close first: an open modal blocks clicks on Easebuzz's payment window.
      setOpen(false);
      const outcome = await openEasebuzzCheckout(o.order_id, o.checkout);
      if (outcome.ok === false) {
        toast.error(outcome.message);
        setBusy(false);
        return;
      }
      await handleResult(o, outcome.response);
      return;
    }
    const approved = await approveTestPayment(o.payment_id);
    if (!("response" in approved)) {
      toast.error(approved.message);
      setBusy(false);
      return;
    }
    await handleResult(o, approved.response);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            {noActivePlan ? `Reactivate on ${toLabel}` : `${willBeScheduled ? "Schedule" : "Upgrade to"} ${toLabel}`}
            {isTest && <TestModeBadge />}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Pay ₹{shownPrice.toLocaleString("en-IN")}{annual ? " for one year" : "/month"} to {noActivePlan ? "reactivate" : "switch"} to {toLabel} — {schedulingMessage}
          </p>
          {annualAvailable && (
            <div role="radiogroup" aria-label="Billing period" className="grid grid-cols-2 gap-2">
              {([
                { key: "monthly" as const, title: "Monthly", detail: `₹${monthlyStandard.toLocaleString("en-IN")}/month` },
                {
                  key: "annual" as const,
                  title: "Annual",
                  detail: `₹${annualStandard.toLocaleString("en-IN")}/year · ₹${Math.round(annualPerMonth(annualStandard)).toLocaleString("en-IN")}/month`,
                },
              ]).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  role="radio"
                  aria-checked={period === o.key}
                  onClick={() => setPeriod(o.key)}
                  disabled={busy}
                  className={`rounded-lg border p-3 text-left text-sm transition-colors ${period === o.key ? "border-royal bg-royal/5" : "border-border hover:bg-muted/50"}`}
                >
                  <span className="flex items-center gap-2 font-semibold text-foreground">
                    {o.title}
                    {o.key === "annual" && saving.amount > 0 && (
                      <span className="rounded-full bg-spark px-1.5 py-0.5 text-[10px] font-bold uppercase text-navy">Save ₹{saving.amount.toLocaleString("en-IN")}</span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{o.detail}</span>
                </button>
              ))}
            </div>
          )}
          {hasCustomPrice && (
            <p className="text-xs text-muted-foreground">Your custom price is billed monthly. Annual billing is available on standard prices.</p>
          )}
          {discountsAllowed && (
            <div className="space-y-2" data-testid="discount-section">
              {appliedCode ? (
                <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                  <span>Code <span className="font-semibold">{appliedCode}</span></span>
                  <button type="button" onClick={removeCode} disabled={busy} className="text-xs text-royal underline">Remove</button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input
                    value={codeInput}
                    onChange={(e) => { setCodeInput(e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 32)); setCouponError(null); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyCode(); } }}
                    placeholder="Coupon code"
                    aria-label="Coupon code"
                    className="h-9 uppercase"
                    disabled={busy}
                    autoComplete="off"
                  />
                  <Button type="button" variant="outline" size="sm" className="h-9" onClick={applyCode} disabled={busy || !codeInput.trim()}>Apply</Button>
                </div>
              )}
              {couponError && <p role="alert" className="text-xs text-destructive">{couponError}</p>}
              {betterOffer && <p className="text-xs text-muted-foreground">A better offer was applied instead of this code.</p>}
              {hasDiscount && (
                <div className="space-y-1 rounded-lg border border-border p-3 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>List price</span><span>₹{price.toLocaleString("en-IN")}</span>
                  </div>
                  <div className="flex justify-between text-success">
                    <span>{discountSourceLabel(quote, appliedCode)}</span><span>-₹{quote.amount_off.toLocaleString("en-IN")}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-1 font-semibold text-foreground">
                    <span>Total</span><span>₹{shownPrice.toLocaleString("en-IN")}</span>
                  </div>
                </div>
              )}
              {quoting && !hasDiscount && <p className="text-xs text-muted-foreground">Checking offers…</p>}
            </div>
          )}
          <div>
            <p className="text-xs font-medium mb-1.5">{toLabel} includes:</p>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {features.map((f) => (
                <li key={f} className="flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-royal" />{f}
                </li>
              ))}
            </ul>
          </div>
          {paymentsUnavailable && (
            <p role="alert" className="text-xs text-warning">
              Online payments are not available right now. Please <a href="/contact" className="underline">contact support</a> to {noActivePlan ? "reactivate" : "change"} your plan.
            </p>
          )}
          <Button onClick={startCheckout} disabled={busy || !checkoutReady || paymentsUnavailable} className="w-full">
            {busy ? "Processing…" : `Pay ₹${shownPrice.toLocaleString("en-IN")} & ${willBeScheduled ? "Schedule" : noActivePlan ? "Reactivate" : "Upgrade"}`}
          </Button>
        </div>

      </DialogContent>
    </Dialog>
  );
};

export default UpgradeCheckoutDialog;
