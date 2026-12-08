import { Check, Star } from "lucide-react";
import { usePlanPrices } from "@/hooks/usePlanPrices";
import { usePlatformSettings } from "@/hooks/usePlatformSettings";
import { annualSavings } from "@/lib/planPrices";
import { DEFAULT_APPOINTMENT_CAP, getTierFeatures, TIER_LABELS, TIER_TAGLINES } from "@/lib/planFeatures";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

// Read-only: prices and feature lists come from the same sources as the public pricing page.
const PlansTab = () => {
  const { proPrice, premiumPrice, proAnnualPrice, premiumAnnualPrice } = usePlanPrices();
  const { settings } = usePlatformSettings();
  const rawCap = Number(settings?.basic_appointment_cap);
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : DEFAULT_APPOINTMENT_CAP;

  const plans = [
    { key: "pro" as const, price: proPrice, annual: proAnnualPrice, popular: false },
    { key: "premium" as const, price: premiumPrice, annual: premiumAnnualPrice, popular: true },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-heading text-xl font-bold text-navy dark:text-foreground">Plans</h1>
        <p className="mt-1 text-sm text-muted-foreground">Share these plans with doctors. Doctors choose and pay themselves.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {plans.map((p) => {
          const saving = p.annual > 0 ? annualSavings(p.price, p.annual).amount : 0;
          return (
            <div key={p.key}
              className={`relative rounded-xl border bg-white dark:bg-card p-5 shadow-sm ${p.popular ? "border-royal" : "border-border"}`}>
              {p.popular && (
                <span className="absolute -top-3 left-5 inline-flex items-center gap-1 rounded-full bg-royal dark:bg-primary px-3 py-1 text-xs font-semibold text-white">
                  <Star className="h-3 w-3" aria-hidden="true" /> Most popular
                </span>
              )}
              <h2 className="font-heading text-lg font-bold text-navy dark:text-foreground">{TIER_LABELS[p.key]}</h2>
              <p className="text-sm text-muted-foreground">{TIER_TAGLINES[p.key]}</p>
              <div className="mt-3">
                <span className="font-heading text-3xl font-bold text-navy dark:text-foreground">{inr(p.price)}</span>
                <span className="text-sm text-muted-foreground"> / month</span>
              </div>
              {p.annual > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  or {inr(p.annual)} / year
                  {saving > 0 && <span className="font-medium text-success"> (save {inr(saving)})</span>}
                </p>
              )}
              <ul className="mt-4 space-y-2">
                {getTierFeatures(p.key, cap).map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-navy dark:text-foreground">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-teal" aria-hidden="true" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default PlansTab;
