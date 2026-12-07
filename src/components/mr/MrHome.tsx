import { formatInr, useMrEarnings } from "@/hooks/useMrEarnings";
import { useMrDoctors } from "@/hooks/useMrDoctors";
import { useMrProfile } from "@/hooks/useMrProfile";
import { useMrReferral } from "@/hooks/useMrReferral";
import ActionNeededCard from "./ActionNeededCard";
import CommissionRatesCard from "./CommissionRatesCard";
import MrStatCard from "./MrStatCard";
import MrTeamCard from "./MrTeamCard";
import RecentDoctorsTable from "./RecentDoctorsTable";
import ReferralLinkCard from "./ReferralLinkCard";

const IST = "Asia/Kolkata";

const greeting = (now = new Date()) => {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};

const MrHome = () => {
  const { profile } = useMrProfile();
  const { doctors, loading: doctorsLoading } = useMrDoctors();
  const { monthEarned, lifetimeEarned, rates } = useMrEarnings();
  const referral = useMrReferral();

  const firstName = profile?.full_name?.trim().split(/\s+/)[0] ?? "";

  return (
    <div className="space-y-5">
      <div className="min-w-0">
        <h1 className="font-heading text-2xl font-bold text-[#0D1B6E] md:text-3xl">
          {firstName ? `${greeting()}, ${firstName}` : greeting()}
        </h1>
        <p className="mt-1 text-sm text-slate-600">Share your referral code or link. Here's how your doctors are doing.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MrStatCard
          label="Doctors signed up"
          value={String(referral.signedUp)}
          sub={referral.signedUp > 0 ? `${referral.onTrial} on free trial` : undefined}
          loading={doctorsLoading}
        />
        <MrStatCard label="Paying doctors" value={String(referral.paying)} loading={doctorsLoading} />
        <MrStatCard
          dark
          label="Earned this month"
          value={formatInr(monthEarned)}
          sub={`${formatInr(lifetimeEarned)} lifetime`}
        />
        <MrStatCard label="My MR team" value={String(referral.team.length)} />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2"><ActionNeededCard items={referral.trialsEnding} /></div>
        <ReferralLinkCard code={referral.code} link={referral.link} loading={referral.loading} />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2"><RecentDoctorsTable doctors={doctors.slice(0, 5)} loading={doctorsLoading} /></div>
        <div className="space-y-5">
          <CommissionRatesCard rates={rates} />
          <MrTeamCard team={referral.team} />
        </div>
      </div>
    </div>
  );
};

export default MrHome;
