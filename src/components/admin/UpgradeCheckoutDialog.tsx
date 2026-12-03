import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePlanAccess } from "@/hooks/usePlanAccess";
import { usePaymentMode } from "@/hooks/usePaymentMode";
import { toast } from "sonner";
import { edgeFunctionErrorMessage } from "@/lib/edgeFunctionError";
import { approveTestPayment } from "@/lib/testPayment";
import { paymentErrorInfo } from "@/lib/paymentErrors";
import { TIER_LABELS, TIER_PRICES, hasNoActivePlan, getTierFeatures, getDoctorTierPrice, DEFAULT_APPOINTMENT_CAP } from "@/lib/planFeatures";
import { usePlanPrices, planPricesToRecord } from "@/hooks/usePlanPrices";
import { applyCustomPlanToBullets, isCustomPlanActive } from "@/lib/customPlan";
import { annualPerMonth, annualSavings, type BillingPeriod } from "@/lib/planPrices";
import { useCustomPlan } from "@/hooks/useCustomPlan";
import TestModeBadge from "@/components/shared/TestModeBadge";
import { formatDistanceToNow, parseISO } from "date-fns";

type Order = { order_id: string; amount: number; currency: string; payment_id: string };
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
  const { isMock, unavailable } = usePaymentMode();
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
    const { data, error } = await supabase.functions.invoke("verify-plan-upgrade-payment", {
      body: {
        payment_id: o.payment_id,
        razorpay_order_id: response.razorpay_order_id,
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_signature: response.razorpay_signature,
      },
    });
    verifying.current = false;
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

  // Test payments: order -> automatic approval -> verify, with no popup and no extra click.
  const startCheckout = async () => {
    if (busy || !checkoutReady || paymentsUnavailable) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("create-plan-upgrade-order", {
      // Monthly sends no billing_period (the server default), so an older order function still works.
      body: annual ? { target_tier: targetTier, billing_period: "annual" } : { target_tier: targetTier },
    });
    if (error || !data?.payment_id) {
      const info = await paymentErrorInfo(error, "Couldn't start checkout. Please try again shortly.");
      if (info.unavailable) setUnavailableNow(true);
      toast.error(info.message);
      setBusy(false);
      return;
    }
    const o: Order = data;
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
            {isMock && <TestModeBadge />}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Pay ₹{price.toLocaleString("en-IN")}{annual ? " for one year" : "/month"} to {noActivePlan ? "reactivate" : "switch"} to {toLabel} — {schedulingMessage}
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
            {busy ? "Processing…" : `Pay ₹${price.toLocaleString("en-IN")} & ${willBeScheduled ? "Schedule" : noActivePlan ? "Reactivate" : "Upgrade"}`}
          </Button>
        </div>

      </DialogContent>
    </Dialog>
  );
};

export default UpgradeCheckoutDialog;
