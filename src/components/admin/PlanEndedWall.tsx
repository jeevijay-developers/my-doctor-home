import { Link } from "react-router-dom";
import { Check, LifeBuoy, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import UpgradeCheckoutDialog from "@/components/admin/UpgradeCheckoutDialog";
import { useProfile } from "@/hooks/useProfile";
import { useCustomPlan } from "@/hooks/useCustomPlan";
import { usePlanPrices, planPricesToRecord } from "@/hooks/usePlanPrices";
import { usePlatformSettings } from "@/hooks/usePlatformSettings";
import { DEFAULT_APPOINTMENT_CAP, TIER_LABELS, TIER_TAGLINES, getDoctorTierPrice, getTierFeatures } from "@/lib/planFeatures";
import { SUPPORT_HOURS_LABEL } from "@/lib/contactHours";
import { formatIstDate } from "@/lib/istDate";

export const SUPPORT_EMAIL = "support@doctylia.com";

export type PlanEndedReason = "trial" | "plan" | "cancelled";

const SupportLinks = () => (
  <p className="mt-4 text-sm text-muted-foreground">
    Questions? Email{" "}
    <a className="font-medium text-royal underline-offset-2 hover:underline" href={`mailto:${SUPPORT_EMAIL}`}>
      {SUPPORT_EMAIL}
    </a>{" "}
    or use our{" "}
    <Link className="font-medium text-royal underline-offset-2 hover:underline" to="/contact">
      contact page
    </Link>{" "}
    ({SUPPORT_HOURS_LABEL}).
  </p>
);

/**
 * The full-page wall a doctor sees once the read-only grace period has passed, or when the
 * account is suspended. It explains what happened, what is kept, and (unless suspended) lets
 * the doctor pick Pro or Premium and pay right here: the billing page sits behind this wall.
 */
const PlanEndedWall = ({ reason, endedOn, onLogOut }: { reason: PlanEndedReason; endedOn: string | null; onLogOut: () => void }) => {
  const { profile } = useProfile();
  const { customPlan } = useCustomPlan();
  const { proPrice, premiumPrice } = usePlanPrices();
  const { settings } = usePlatformSettings();
  const livePrices = planPricesToRecord({ proPrice, premiumPrice });
  const capSetting = Number(settings.basic_appointment_cap);
  const cap = Number.isFinite(capSetting) && capSetting > 0 ? capSetting : DEFAULT_APPOINTMENT_CAP;

  if (reason === "cancelled") {
    return (
      <main className="min-h-screen flex items-center justify-center bg-secondary p-6" aria-labelledby="plan-wall-title">
        <div className="max-w-md text-center bg-card border rounded-2xl p-8 shadow-lg">
          <LifeBuoy className="h-8 w-8 text-royal mx-auto mb-3" aria-hidden="true" />
          <h1 id="plan-wall-title" className="font-heading font-bold text-2xl text-primary mb-2">Account suspended</h1>
          <p className="text-muted-foreground">
            Your Doctylia account is currently suspended, so plans can't be bought or renewed until the suspension is lifted.
            Your data has not been deleted.
          </p>
          <Button asChild className="mt-5 w-full bg-royal hover:bg-royal/90">
            <a href={`mailto:${SUPPORT_EMAIL}?subject=Suspended%20account`}><Mail className="h-4 w-4 mr-2" aria-hidden="true" />Contact support</a>
          </Button>
          <SupportLinks />
          <button onClick={onLogOut} className="mt-4 text-royal text-sm hover:underline block mx-auto">Log out</button>
        </div>
      </main>
    );
  }

  const isTrial = reason === "trial";
  const ended = endedOn ? formatIstDate(endedOn) : null;
  const tiers = (["pro", "premium"] as const).map((tier) => ({
    tier,
    label: TIER_LABELS[tier],
    price: getDoctorTierPrice(tier, profile, livePrices, customPlan),
    features: getTierFeatures(tier, cap),
  }));

  return (
    <main className="min-h-screen flex items-center justify-center bg-secondary p-4 sm:p-6" aria-labelledby="plan-wall-title">
      <div className="w-full max-w-3xl bg-card border rounded-2xl p-6 sm:p-8 shadow-lg">
        <h1 id="plan-wall-title" className="font-heading font-bold text-2xl text-primary">
          {isTrial ? "Your free trial has ended" : "Your plan has expired"}
        </h1>
        <p className="mt-2 text-muted-foreground">
          {isTrial
            ? `Your free trial${ended ? ` ended on ${ended}` : " has ended"}.`
            : `Your paid plan${ended ? ` ended on ${ended}` : " has ended"}.`}{" "}
          Dashboard access is paused until you {isTrial ? "choose a plan" : "renew"}.
        </p>

        <section aria-labelledby="plan-wall-kept" className="mt-4 rounded-xl bg-secondary p-4 text-sm">
          <h2 id="plan-wall-kept" className="font-semibold text-foreground">What happens to your data</h2>
          <p className="mt-1 text-muted-foreground">
            Nothing has been deleted. Your patients, appointments, prescriptions, invoices and settings are saved, and they
            are all back as soon as you {isTrial ? "subscribe" : "renew"}. You can pick either plan and switch later.
          </p>
        </section>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {tiers.map((t) => (
            <section key={t.tier} aria-labelledby={`plan-wall-${t.tier}`} className="rounded-xl border p-4 flex flex-col">
              <h2 id={`plan-wall-${t.tier}`} className="font-heading font-bold text-lg text-primary">{t.label}</h2>
              <p className="text-xs text-muted-foreground">{TIER_TAGLINES[t.tier]}</p>
              <p className="mt-2">
                <span className="text-2xl font-bold text-foreground">₹{t.price.toLocaleString("en-IN")}</span>
                <span className="text-sm text-muted-foreground"> / month</span>
              </p>
              <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground flex-1">
                {t.features.map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <Check className="h-4 w-4 mt-0.5 shrink-0 text-success" aria-hidden="true" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <UpgradeCheckoutDialog
                targetTier={t.tier}
                trigger={
                  <Button className="mt-4 w-full bg-royal hover:bg-royal/90">
                    {isTrial ? `Subscribe to ${t.label}` : `Renew ${t.label}`}
                  </Button>
                }
              />
            </section>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Billed monthly, with no automatic renewal. You see the exact amount before you pay.
        </p>

        <div className="mt-4 text-center">
          <SupportLinks />
          <button onClick={onLogOut} className="mt-4 text-royal text-sm hover:underline">Log out</button>
        </div>
      </div>
    </main>
  );
};

export default PlanEndedWall;
